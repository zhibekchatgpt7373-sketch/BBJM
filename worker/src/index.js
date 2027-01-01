import "../../public/content.js";

const testById = new Map((globalThis.BBJM_TESTS || []).map((test) => [test.id, test]));
const encoder = new TextEncoder();
const SESSION_DAYS = 30;
const TEACHER_KEY_PATTERN = /^USTAZ-[0-9A-F]{16}$/;

const cleanText = (value, limit) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, limit) : "";
const normalizeName = (value) => cleanText(value, 60).normalize("NFKC").toLocaleLowerCase("kk");
const nowIso = () => new Date().toISOString();

function randomHex(byteCount) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

async function digestHex(value) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

async function hashTeacherKey(key, salt = randomHex(16).toLowerCase()) {
  const imported = await crypto.subtle.importKey("raw", encoder.encode(key), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: hexToBytes(salt), iterations: 100_000, hash: "SHA-256" }, imported, 256);
  return { salt, hash: bytesToHex(new Uint8Array(bits)) };
}

async function verifyTeacherKey(key, salt, expectedHex) {
  if (!key || !salt || !expectedHex) return false;
  const { hash } = await hashTeacherKey(key, salt);
  if (hash.length !== expectedHex.length) return false;
  let difference = 0;
  for (let index = 0; index < hash.length; index += 1) difference |= hash.charCodeAt(index) ^ expectedHex.charCodeAt(index);
  return difference === 0;
}

function allowedOrigins(env) {
  return new Set(String(env.ALLOWED_ORIGINS || "https://zhibekchatgpt7373-sketch.github.io")
    .split(",").map((origin) => origin.trim()).filter(Boolean));
}

function jsonResponse(data, status, origin, allowOrigin) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin"
  });
  if (origin && allowOrigin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    headers.set("Access-Control-Max-Age", "600");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function fail(status, message) {
  return { status, data: { error: message } };
}

async function readBody(request) {
  const raw = await request.text();
  if (raw.length > 100_000) throw new Error("REQUEST_TOO_LARGE");
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw new Error("INVALID_JSON"); }
}

function publicClass(row) {
  return { id: row.id, name: row.name, code: row.class_code, createdAt: row.created_at };
}

function parseAttempt(row) {
  return {
    id: row.id,
    testId: row.test_id,
    testTitle: row.test_title,
    score: row.score,
    total: row.total,
    percent: row.percent,
    answers: JSON.parse(row.answers_json),
    elapsedSeconds: row.elapsed_seconds,
    focusLossCount: row.focus_loss_count,
    focusLosses: JSON.parse(row.focus_losses_json),
    submittedAt: row.submitted_at
  };
}

async function attemptsForStudent(db, studentId) {
  const { results = [] } = await db.prepare(`
    SELECT id, test_id, test_title, score, total, percent, answers_json,
           elapsed_seconds, focus_loss_count, focus_losses_json, submitted_at
    FROM attempts WHERE student_id = ? ORDER BY submitted_at DESC
  `).bind(studentId).all();
  return results.map(parseAttempt);
}

async function createSession(db, user) {
  const token = randomHex(32).toLowerCase();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const tokenHash = await digestHex(token);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(createdAt),
    db.prepare("INSERT INTO sessions (token_hash, role, class_id, student_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(tokenHash, user.role, user.classId, user.studentId || null, createdAt, expiresAt)
  ]);
  return token;
}

async function sessionFor(request, db) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = await digestHex(token);
  return db.prepare(`
    SELECT token_hash, role, class_id, student_id
    FROM sessions WHERE token_hash = ? AND expires_at > ?
  `).bind(tokenHash, nowIso()).first();
}

async function classById(db, classId) {
  return db.prepare("SELECT id, name, class_code, teacher_name, created_at FROM classes WHERE id = ?")
    .bind(classId).first();
}

async function classByName(db, name) {
  return db.prepare("SELECT id, name, class_code, teacher_name, created_at FROM classes WHERE normalized_name = ?")
    .bind(normalizeName(name)).first();
}

async function studentForSession(db, session) {
  if (!session?.student_id) return null;
  return db.prepare("SELECT id, class_id, nickname, created_at FROM students WHERE id = ? AND class_id = ?")
    .bind(session.student_id, session.class_id).first();
}

function publicStudent(row, attempts, openFocusLossCount = 0) {
  return { id: row.id, nickname: row.nickname, createdAt: row.created_at, attempts, openFocusLossCount };
}

async function api(request, env, url) {
  const { DB } = env;
  const method = request.method.toUpperCase();

  if (method === "GET" && url.pathname === "/api/status") {
    return { status: 200, data: { ok: true, title: "ББЖМ Smart", tests: testById.size, questionsPerTest: 15 } };
  }

  if (method === "POST" && url.pathname === "/api/classes") {
    const body = await readBody(request);
    const teacherName = cleanText(body.teacherName, 60);
    const name = cleanText(body.name, 48);
    const normalizedName = normalizeName(name);
    if (teacherName.length < 2 || name.length < 2) return fail(400, "Мұғалімнің аты мен сынып атауын толық жазыңыз.");
    const existing = await DB.prepare("SELECT id FROM classes WHERE normalized_name = ?").bind(normalizedName).first();
    if (existing) return fail(409, "Бұл сынып атауы бар. Атауына мұғалімнің тегін немесе мектепті қосыңыз.");

    const id = crypto.randomUUID();
    const classCode = `BB-${randomHex(3)}`;
    const teacherKey = `USTAZ-${randomHex(8)}`;
    const secret = await hashTeacherKey(teacherKey);
    const createdAt = nowIso();
    try {
      await DB.prepare(`
        INSERT INTO classes (id, name, normalized_name, class_code, teacher_name, teacher_salt, teacher_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(id, name, normalizedName, classCode, teacherName, secret.salt, secret.hash, createdAt).run();
    } catch {
      return fail(409, "Сынып атауы қайталанып кетті. Басқа атаумен қайталап көріңіз.");
    }
    const token = await createSession(DB, { role: "teacher", classId: id });
    return { status: 201, data: { token, teacherKey, class: { id, name, code: classCode, createdAt } } };
  }

  if (method === "POST" && url.pathname === "/api/students/join") {
    const body = await readBody(request);
    const className = cleanText(body.className ?? body.class, 48);
    const nickname = cleanText(body.name ?? body.studentName ?? body.nickname, 60);
    const item = className
      ? await classByName(DB, className)
      : await DB.prepare("SELECT id, name, class_code, teacher_name, created_at FROM classes WHERE class_code = ?")
        .bind(cleanText(body.code, 24).toUpperCase()).first();
    if (!item) return fail(404, "Сынып табылмады. Сынып атауын мұғалімнен нақтылап алыңыз.");
    if (nickname.length < 2) return fail(400, "Аты-жөніңізді толық жазыңыз.");
    const normalizedNickname = normalizeName(nickname);
    let student = await DB.prepare("SELECT id, class_id, nickname, created_at FROM students WHERE class_id = ? AND normalized_nickname = ?")
      .bind(item.id, normalizedNickname).first();
    let status = 200;
    if (!student) {
      const id = crypto.randomUUID();
      const createdAt = nowIso();
      try {
        await DB.prepare("INSERT INTO students (id, class_id, nickname, normalized_nickname, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(id, item.id, nickname, normalizedNickname, createdAt).run();
      } catch {
        student = await DB.prepare("SELECT id, class_id, nickname, created_at FROM students WHERE class_id = ? AND normalized_nickname = ?")
          .bind(item.id, normalizedNickname).first();
      }
      if (!student) student = { id, class_id: item.id, nickname, created_at: createdAt };
      status = 201;
    }
    const token = await createSession(DB, { role: "student", classId: item.id, studentId: student.id });
    const attempts = await attemptsForStudent(DB, student.id);
    return { status, data: { token, class: publicClass(item), student: { id: student.id, nickname: student.nickname }, attempts } };
  }

  if (method === "POST" && url.pathname === "/api/login") {
    const body = await readBody(request);
    const key = cleanText(body.key, 80).toUpperCase();
    if (body.role === "teacher") {
      if (!TEACHER_KEY_PATTERN.test(key)) return fail(401, "Мұғалім коды сәйкес келмеді.");
      const { results = [] } = await DB.prepare("SELECT id, name, class_code, teacher_name, teacher_salt, teacher_hash, created_at FROM classes").all();
      let item = null;
      for (const candidate of results) {
        if (await verifyTeacherKey(key, candidate.teacher_salt, candidate.teacher_hash)) { item = candidate; break; }
      }
      if (!item) return fail(401, "Мұғалім коды сәйкес келмеді.");
      const token = await createSession(DB, { role: "teacher", classId: item.id });
      return { status: 200, data: { token, class: publicClass(item), teacherName: item.teacher_name } };
    }
    if (body.role === "student") {
      const item = body.className ? await classByName(DB, body.className) : await DB.prepare("SELECT id, name, class_code, teacher_name, created_at FROM classes WHERE class_code = ?")
        .bind(cleanText(body.code, 24).toUpperCase()).first();
      if (!item) return fail(404, "Сынып табылмады.");
      const nickname = cleanText(body.nickname, 60);
      const student = await DB.prepare("SELECT id, class_id, nickname, created_at FROM students WHERE class_id = ? AND normalized_nickname = ?")
        .bind(item.id, normalizeName(nickname)).first();
      if (!student) return fail(401, "Оқушының аты сәйкес келмеді.");
      const token = await createSession(DB, { role: "student", classId: item.id, studentId: student.id });
      return { status: 200, data: { token, class: publicClass(item), student: { id: student.id, nickname: student.nickname }, attempts: await attemptsForStudent(DB, student.id) } };
    }
    return fail(400, "Кіру түрін таңдаңыз.");
  }

  if (method === "GET" && url.pathname === "/api/me") {
    const session = await sessionFor(request, DB);
    if (!session) return fail(401, "Қайта кіріңіз.");
    const item = await classById(DB, session.class_id);
    if (!item) return fail(404, "Сынып табылмады.");
    if (session.role === "teacher") return { status: 200, data: { role: "teacher", class: publicClass(item), teacherName: item.teacher_name } };
    const student = await studentForSession(DB, session);
    if (!student) return fail(404, "Оқушы профилі табылмады.");
    return { status: 200, data: { role: "student", class: publicClass(item), student: { id: student.id, nickname: student.nickname }, attempts: await attemptsForStudent(DB, student.id) } };
  }

  if (method === "POST" && url.pathname === "/api/focus-loss") {
    const session = await sessionFor(request, DB);
    if (!session || session.role !== "student") return fail(401, "Үзілісті тіркеу үшін оқушы болып кіріңіз.");
    const student = await studentForSession(DB, session);
    if (!student) return fail(404, "Оқушы профилі табылмады.");
    const body = await readBody(request);
    const test = testById.get(cleanText(body.testId, 24));
    const sessionId = cleanText(body.sessionId, 80);
    const eventId = cleanText(body.event?.id, 80);
    if (!test || !sessionId || !eventId) return fail(400, "Үзіліс деректері жарамсыз.");
    const at = typeof body.event?.at === "string" && !Number.isNaN(Date.parse(body.event.at)) ? new Date(body.event.at).toISOString() : nowIso();
    const reason = ["hidden", "blur", "pagehide"].includes(body.event?.reason) ? body.event.reason : "unknown";
    await DB.batch([
      DB.prepare("INSERT OR IGNORE INTO integrity_events (id, student_id, session_id, test_id, occurred_at, reason) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(eventId, student.id, sessionId, test.id, at, reason),
      DB.prepare(`DELETE FROM integrity_events WHERE student_id = ? AND id IN (
        SELECT id FROM integrity_events WHERE student_id = ? ORDER BY occurred_at DESC LIMIT -1 OFFSET 200
      )`).bind(student.id, student.id)
    ]);
    return { status: 201, data: { saved: true } };
  }

  if (method === "POST" && url.pathname === "/api/attempts") {
    const session = await sessionFor(request, DB);
    if (!session || session.role !== "student") return fail(401, "Нәтижені сақтау үшін оқушы болып кіріңіз.");
    const student = await studentForSession(DB, session);
    if (!student) return fail(404, "Оқушы профилі табылмады.");
    const body = await readBody(request);
    const test = testById.get(cleanText(body.testId, 24));
    if (!test || !Array.isArray(body.answers)) return fail(400, "Тест деректері жарамсыз.");

    const sentById = new Map();
    for (const row of body.answers.slice(0, 15)) {
      const questionId = cleanText(row?.questionId, 40);
      if (!sentById.has(questionId)) sentById.set(questionId, row?.selected === null ? null : Number(row?.selected));
    }
    const answers = test.questions.map((question, index) => {
      const questionId = `${test.id}-${index + 1}`;
      const candidate = sentById.get(questionId);
      const selected = Number.isInteger(candidate) && candidate >= 0 && candidate <= 3 ? candidate : null;
      return { questionId, selected, correct: question.correct, skill: question.skill };
    });
    const score = answers.reduce((sum, answer) => sum + (answer.selected === answer.correct ? 1 : 0), 0);
    const sessionId = cleanText(body.sessionId, 80);
    const { results: storedEvents = [] } = sessionId
      ? await DB.prepare("SELECT id, occurred_at, reason FROM integrity_events WHERE student_id = ? AND session_id = ? ORDER BY occurred_at DESC LIMIT 20")
        .bind(student.id, sessionId).all()
      : { results: [] };
    const fromClient = Array.isArray(body.focusLosses) ? body.focusLosses.slice(-20).map((event) => ({
      id: cleanText(event?.id, 80),
      at: typeof event?.at === "string" && !Number.isNaN(Date.parse(event.at)) ? new Date(event.at).toISOString() : nowIso(),
      reason: ["hidden", "blur", "pagehide"].includes(event?.reason) ? event.reason : "unknown"
    })).filter((event) => event.id) : [];
    const lossesById = new Map();
    for (const event of storedEvents) lossesById.set(event.id, { id: event.id, at: event.occurred_at, reason: event.reason });
    for (const event of fromClient) lossesById.set(event.id, event);
    const focusLosses = [...lossesById.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-20);
    const attempt = {
      id: crypto.randomUUID(),
      testId: test.id,
      testTitle: test.title,
      score,
      total: test.questions.length,
      percent: Math.round(score / test.questions.length * 100),
      answers,
      elapsedSeconds: Math.min(1800, Math.max(0, Number(body.elapsedSeconds) || 0)),
      focusLossCount: focusLosses.length,
      focusLosses,
      submittedAt: nowIso()
    };
    await DB.batch([
      DB.prepare(`INSERT INTO attempts (
        id, student_id, test_id, test_title, score, total, percent, answers_json,
        elapsed_seconds, focus_loss_count, focus_losses_json, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(attempt.id, student.id, attempt.testId, attempt.testTitle, attempt.score, attempt.total, attempt.percent,
          JSON.stringify(attempt.answers), attempt.elapsedSeconds, attempt.focusLossCount, JSON.stringify(attempt.focusLosses), attempt.submittedAt),
      DB.prepare("DELETE FROM integrity_events WHERE student_id = ? AND session_id = ?").bind(student.id, sessionId)
    ]);
    return { status: 201, data: { attempt } };
  }

  if (method === "GET" && url.pathname === "/api/teacher/report") {
    const session = await sessionFor(request, DB);
    if (!session || session.role !== "teacher") return fail(401, "Мұғалім кілтімен кіріңіз.");
    const item = await classById(DB, session.class_id);
    if (!item) return fail(404, "Сынып табылмады.");
    const { results: rows = [] } = await DB.prepare("SELECT id, class_id, nickname, created_at FROM students WHERE class_id = ? ORDER BY nickname")
      .bind(item.id).all();
    const { results: attemptRows = [] } = await DB.prepare(`
      SELECT a.*, s.nickname, s.id AS student_id
      FROM attempts a JOIN students s ON s.id = a.student_id
      WHERE s.class_id = ? ORDER BY a.submitted_at DESC
    `).bind(item.id).all();
    const { results: focusRows = [] } = await DB.prepare(`
      SELECT student_id, COUNT(*) AS count FROM integrity_events
      WHERE student_id IN (SELECT id FROM students WHERE class_id = ?) GROUP BY student_id
    `).bind(item.id).all();
    const attempts = attemptRows.map((row) => ({ ...parseAttempt(row), nickname: row.nickname, studentId: row.student_id }));
    const attemptsByStudent = new Map();
    for (const attempt of attempts) {
      if (!attemptsByStudent.has(attempt.studentId)) attemptsByStudent.set(attempt.studentId, []);
      attemptsByStudent.get(attempt.studentId).push(attempt);
    }
    const focusByStudent = new Map(focusRows.map((row) => [row.student_id, row.count]));
    const students = rows.map((row) => publicStudent(row, attemptsByStudent.get(row.id) || [], focusByStudent.get(row.id) || 0));
    const scoreValues = attempts.map((attempt) => attempt.percent);
    return { status: 200, data: {
      class: publicClass(item),
      teacherName: item.teacher_name,
      students,
      attempts,
      average: scoreValues.length ? Math.round(scoreValues.reduce((sum, value) => sum + value, 0) / scoreValues.length) : null
    } };
  }

  return fail(404, "Сұралған бағыт табылмады.");
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const origins = allowedOrigins(env);
    const originAllowed = !origin || origins.has(origin);
    if (!originAllowed) return jsonResponse({ error: "Бұл сайттан сұрау жіберуге рұқсат жоқ." }, 403, null, false);
    if (request.method === "OPTIONS") return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin || "null",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin"
      }
    });
    try {
      const result = await api(request, env, new URL(request.url));
      return jsonResponse(result.data, result.status, origin, true);
    } catch (error) {
      if (error.message === "REQUEST_TOO_LARGE") return jsonResponse({ error: "Сұрау көлемі тым үлкен." }, 413, origin, true);
      if (error.message === "INVALID_JSON") return jsonResponse({ error: "JSON дерегін оқу мүмкін болмады." }, 400, origin, true);
      console.error("BBJM API request failed", error?.message || "unknown error");
      return jsonResponse({ error: "Сервер сұрауды өңдей алмады." }, 500, origin, true);
    }
  }
};
