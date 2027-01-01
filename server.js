"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const tests = require("./public/content.js");

const root = __dirname;
const publicDir = path.join(root, "public");
const dataDir = path.join(root, "data");
const dbFile = path.join(dataDir, "bbjm-data.json");
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const sessions = new Map();
const testById = new Map(tests.map((test) => [test.id, test]));

fs.mkdirSync(dataDir, { recursive: true });
let store = { classes: [] };
if (fs.existsSync(dbFile)) {
  try {
    const saved = JSON.parse(fs.readFileSync(dbFile, "utf8"));
    if (saved && Array.isArray(saved.classes)) store = saved;
  } catch (error) {
    console.error("Could not read the local data file:", error.message);
    process.exitCode = 1;
    throw error;
  }
}

let persistQueue = Promise.resolve();
function persist() {
  persistQueue = persistQueue.then(async () => {
    const temporary = `${dbFile}.tmp`;
    await fs.promises.writeFile(temporary, JSON.stringify(store, null, 2), "utf8");
    await fs.promises.rename(temporary, dbFile);
  });
  return persistQueue;
}

function json(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  res.end(JSON.stringify(value));
}

function fail(res, status, message) {
  json(res, status, { error: message });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 100_000) {
        reject(new Error("Сұрау көлемі тым үлкен."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error("JSON дерегін оқу мүмкін болмады.")); }
    });
    req.on("error", reject);
  });
}

function cleanText(value, limit) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";
}

function makeKey(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function hashKey(key, salt = crypto.randomBytes(16).toString("hex")) {
  return { salt, hash: crypto.scryptSync(key, salt, 64).toString("hex") };
}

function verifyKey(key, salt, expectedHex) {
  if (!key || !salt || !expectedHex) return false;
  const actual = crypto.scryptSync(key, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}

function publicStudent(student) {
  return {
    id: student.id,
    nickname: student.nickname,
    createdAt: student.createdAt,
    attempts: student.attempts,
    openFocusLossCount: student.integrityEvents?.length || 0
  };
}

function publicClass(item) {
  return { id: item.id, name: item.name, code: item.code, createdAt: item.createdAt };
}

function findClass(code) {
  const normalized = cleanText(code, 24).toUpperCase();
  return store.classes.find((item) => item.code === normalized);
}

function normalizeName(value) {
  return cleanText(value, 60).toLocaleLowerCase("kk");
}

function findClassByName(name) {
  const normalized = normalizeName(name);
  const matches = store.classes.filter((item) => normalizeName(item.name) === normalized);
  return matches.length === 1 ? matches[0] : null;
}

function sessionFor(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return token ? sessions.get(token) : null;
}

function newSession(user) {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, user);
  return token;
}

function sessionClass(session) {
  return store.classes.find((item) => item.id === session.classId);
}

async function api(req, res, url) {
  try {
    if (req.method === "GET" && url.pathname === "/api/status") {
      return json(res, 200, { ok: true, title: "ББЖМ Smart", tests: tests.length, questionsPerTest: 15 });
    }

    if (req.method === "POST" && url.pathname === "/api/classes") {
      const body = await readBody(req);
      const teacherName = cleanText(body.teacherName, 60);
      const name = cleanText(body.name, 48);
      if (teacherName.length < 2 || name.length < 2) return fail(res, 400, "Мұғалімнің аты мен сынып атауын толық жазыңыз.");
      if (store.classes.some((item) => normalizeName(item.name) === normalizeName(name))) return fail(res, 409, "Бұл сынып атауы бар. Атауына мұғалімнің тегін немесе мектепті қосыңыз.");
      let code;
      do { code = `BB-${crypto.randomBytes(3).toString("hex").toUpperCase()}`; }
      while (store.classes.some((item) => item.code === code));
      const teacherKey = makeKey("USTAZ");
      const secret = hashKey(teacherKey);
      const item = {
        id: crypto.randomUUID(), name, code, teacherName,
        teacherSalt: secret.salt, teacherHash: secret.hash,
        createdAt: new Date().toISOString(), students: []
      };
      store.classes.push(item);
      await persist();
      const token = newSession({ role: "teacher", classId: item.id });
      return json(res, 201, { token, teacherKey, class: publicClass(item) });
    }

    if (req.method === "POST" && url.pathname === "/api/students/join") {
      const body = await readBody(req);
      const className = cleanText(body.className ?? body.class, 48);
      const nickname = cleanText(body.name ?? body.studentName ?? body.nickname, 60);
      const item = className ? findClassByName(className) : findClass(body.code);
      if (!item) return fail(res, 404, "Сынып табылмады. Сынып атауын мұғалімнен нақтылап алыңыз.");
      if (nickname.length < 2) return fail(res, 400, "Аты-жөніңізді толық жазыңыз.");
      const existing = item.students.find((student) => normalizeName(student.nickname ?? student.name) === normalizeName(nickname));
      if (existing) {
        const token = newSession({ role: "student", classId: item.id, studentId: existing.id });
        return json(res, 200, { token, class: publicClass(item), student: { id: existing.id, nickname: existing.nickname ?? existing.name }, attempts: existing.attempts || [] });
      }
      const student = {
        id: crypto.randomUUID(), nickname,
        createdAt: new Date().toISOString(), attempts: []
      };
      item.students.push(student);
      await persist();
      const token = newSession({ role: "student", classId: item.id, studentId: student.id });
      return json(res, 201, { token, class: publicClass(item), student: { id: student.id, nickname }, attempts: [] });
    }

    if (req.method === "POST" && url.pathname === "/api/login") {
      const body = await readBody(req);
      const key = cleanText(body.key, 80).toUpperCase();
      if (body.role === "teacher") {
        const item = body.code ? findClass(body.code) : store.classes.find((entry) => verifyKey(key, entry.teacherSalt, entry.teacherHash));
        if (!item || !verifyKey(key, item.teacherSalt, item.teacherHash)) return fail(res, 401, "Мұғалім коды сәйкес келмеді.");
        const token = newSession({ role: "teacher", classId: item.id });
        return json(res, 200, { token, class: publicClass(item), teacherName: item.teacherName });
      }
      if (body.role === "student") {
        const item = body.className ? findClassByName(body.className) : findClass(body.code);
        if (!item) return fail(res, 404, "Сынып табылмады.");
        const nickname = cleanText(body.nickname, 36);
        const student = item.students.find((person) => person.nickname.toLocaleLowerCase("kk") === nickname.toLocaleLowerCase("kk"));
        if (!student || student.keyHash && !verifyKey(key, student.keySalt, student.keyHash)) return fail(res, 401, "Оқушының аты сәйкес келмеді.");
        const token = newSession({ role: "student", classId: item.id, studentId: student.id });
        return json(res, 200, { token, class: publicClass(item), student: { id: student.id, nickname: student.nickname }, attempts: student.attempts });
      }
      return fail(res, 400, "Кіру түрін таңдаңыз.");
    }

    if (req.method === "GET" && url.pathname === "/api/me") {
      const session = sessionFor(req);
      if (!session) return fail(res, 401, "Қайта кіріңіз.");
      const item = sessionClass(session);
      if (!item) return fail(res, 404, "Сынып табылмады.");
      if (session.role === "teacher") return json(res, 200, { role: "teacher", class: publicClass(item), teacherName: item.teacherName });
      const student = item.students.find((person) => person.id === session.studentId);
      if (!student) return fail(res, 404, "Оқушы профилі табылмады.");
      return json(res, 200, { role: "student", class: publicClass(item), student: { id: student.id, nickname: student.nickname }, attempts: student.attempts });
    }

    if (req.method === "POST" && url.pathname === "/api/focus-loss") {
      const session = sessionFor(req);
      if (!session || session.role !== "student") return fail(res, 401, "Үзілісті тіркеу үшін оқушы болып кіріңіз.");
      const item = sessionClass(session);
      const student = item && item.students.find((person) => person.id === session.studentId);
      if (!student) return fail(res, 404, "Оқушы профилі табылмады.");
      const body = await readBody(req);
      const test = testById.get(cleanText(body.testId, 24));
      const sessionId = cleanText(body.sessionId, 80);
      const eventId = cleanText(body.event?.id, 80);
      if (!test || !sessionId || !eventId) return fail(res, 400, "Үзіліс деректері жарамсыз.");
      student.integrityEvents ||= [];
      const known = student.integrityEvents.find((event) => event.id === eventId);
      if (known) return json(res, 200, { saved: true, duplicate: true });
      student.integrityEvents.push({
        id: eventId,
        sessionId,
        testId: test.id,
        at: typeof body.event?.at === "string" && !Number.isNaN(Date.parse(body.event.at)) ? new Date(body.event.at).toISOString() : new Date().toISOString(),
        reason: ["hidden", "blur", "pagehide"].includes(body.event?.reason) ? body.event.reason : "unknown"
      });
      student.integrityEvents = student.integrityEvents.slice(-200);
      await persist();
      return json(res, 201, { saved: true });
    }

    if (req.method === "POST" && url.pathname === "/api/attempts") {
      const session = sessionFor(req);
      if (!session || session.role !== "student") return fail(res, 401, "Нәтижені сақтау үшін оқушы болып кіріңіз.");
      const item = sessionClass(session);
      const student = item && item.students.find((person) => person.id === session.studentId);
      if (!student) return fail(res, 404, "Оқушы профилі табылмады.");
      const body = await readBody(req);
      const test = testById.get(cleanText(body.testId, 24));
      if (!test || !Array.isArray(body.answers)) return fail(res, 400, "Тест деректері жарамсыз.");
      const byId = new Map(test.questions.map((q, index) => [`${test.id}-${index + 1}`, q]));
      const answers = [];
      for (const row of body.answers.slice(0, 15)) {
        const q = byId.get(cleanText(row.questionId, 40));
        const selected = row.selected === null ? null : Number(row.selected);
        if (!q || (selected !== null && (!Number.isInteger(selected) || selected < 0 || selected > 3))) continue;
        answers.push({ questionId: cleanText(row.questionId, 40), selected, correct: q.correct, skill: q.skill });
      }
      const score = answers.reduce((sum, row) => sum + (row.selected === row.correct ? 1 : 0), 0);
      const sessionId = cleanText(body.sessionId, 80);
      const storedEvents = (student.integrityEvents || []).filter((event) => event.sessionId === sessionId);
      const submittedEvents = Array.isArray(body.focusLosses) ? body.focusLosses.slice(-20).map((event) => ({
        id: cleanText(event?.id, 80),
        sessionId,
        testId: test.id,
        at: typeof event?.at === "string" && !Number.isNaN(Date.parse(event.at)) ? new Date(event.at).toISOString() : new Date().toISOString(),
        reason: ["hidden", "blur", "pagehide"].includes(event?.reason) ? event.reason : "unknown"
      })).filter((event) => event.id) : [];
      const focusLossesById = new Map([...storedEvents, ...submittedEvents].map((event) => [event.id, event]));
      const focusLosses = [...focusLossesById.values()].slice(-20).map(({ id, at, reason }) => ({ id, at, reason }));
      const attempt = {
        id: crypto.randomUUID(), testId: test.id, testTitle: test.title,
        score, total: test.questions.length, percent: Math.round(score / test.questions.length * 100),
        answers, elapsedSeconds: Math.min(1800, Math.max(0, Number(body.elapsedSeconds) || 0)),
        focusLossCount: focusLosses.length,
        focusLosses,
        submittedAt: new Date().toISOString()
      };
      student.attempts.push(attempt);
      student.integrityEvents = (student.integrityEvents || []).filter((event) => event.sessionId !== sessionId);
      await persist();
      return json(res, 201, { attempt });
    }

    if (req.method === "GET" && url.pathname === "/api/teacher/report") {
      const session = sessionFor(req);
      if (!session || session.role !== "teacher") return fail(res, 401, "Мұғалім кілтімен кіріңіз.");
      const item = sessionClass(session);
      const students = item.students.map(publicStudent);
      const attempts = students.flatMap((student) => student.attempts.map((attempt) => ({ ...attempt, nickname: student.nickname, studentId: student.id })));
      const scoreValues = attempts.map((attempt) => attempt.percent);
      return json(res, 200, {
        class: publicClass(item), teacherName: item.teacherName, students,
        attempts: attempts.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
        average: scoreValues.length ? Math.round(scoreValues.reduce((a, b) => a + b, 0) / scoreValues.length) : null
      });
    }

    return fail(res, 404, "Сұралған бағыт табылмады.");
  } catch (error) {
    console.error(error);
    if (!res.headersSent) fail(res, 500, "Сервер сұрауды өңдей алмады.");
  }
}

function serveStatic(req, res, url) {
  const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const file = path.resolve(publicDir, `.${pathname}`);
  if (!file.startsWith(publicDir + path.sep)) return fail(res, 403, "Қолжетімділік шектелді.");
  fs.readFile(file, (error, bytes) => {
    if (error) return fail(res, 404, "Бет табылмады.");
    const ext = path.extname(file).toLowerCase();
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };
    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'"
    });
    res.end(bytes);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${host}:${port}`);
  if (url.pathname.startsWith("/api/")) return api(req, res, url);
  if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "Бұл әрекетке рұқсат жоқ.");
  return serveStatic(req, res, url);
});

server.listen(port, host, () => {
  console.log(`ББЖМ Smart дайын: http://${host}:${port}`);
  console.log(`Жергілікті дерек файлы: ${dbFile}`);
});

process.on("SIGINT", () => server.close(() => process.exit(0)));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
