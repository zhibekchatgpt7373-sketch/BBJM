(() => {
  "use strict";
  const main = document.getElementById("app-main");
  const modal = document.getElementById("modal-backdrop");
  const modalContent = document.getElementById("modal-content");
  const toast = document.getElementById("toast");
  const apiBase = String(window.BBJM_API_BASE || "").replace(/\/+$/, "");
  const labels = ["A", "B", "C", "D"];
  const classNames = ["9А", "9Б", "9В", "9Г", "9Д"];
  const studentRoster = {
    "9А": ["Әукен Әннұр", "Байжигитова Аяулым", "Джуманов Ерасыл", "Ермекбай Айдана", "Жүсіп Дамила", "Карипова Аружан", "Қабиден Ақсұңқар", "Нұрмұхан Нұрәлі", "Сулейменов Ильхам", "Төлеген Нұралы"]
  };
  const classSelect = (id, name) => `<select class="field" id="${id}" name="${name}" required><option value="" selected disabled>Сыныпты таңдаңыз</option>${classNames.map((className) => `<option value="${className}">${className}</option>`).join("")}</select>`;
  const studentNameControl = (className = "", selectedName = "") => {
    const roster = studentRoster[className];
    if (roster) return `<select class="field" id="student-name" name="name" required><option value="" ${selectedName ? "" : "selected"} disabled>Аты-жөніңізді таңдаңыз</option>${roster.map((name) => `<option value="${esc(name)}" ${name === selectedName ? "selected" : ""}>${esc(name)}</option>`).join("")}</select>`;
    return `<input class="field" id="student-name" name="name" autocomplete="name" placeholder="Мысалы, Айдана Нұрланқызы" required minlength="2" maxlength="60" value="${esc(selectedName)}">`;
  };
  const newId = () => globalThis.crypto?.randomUUID?.() || `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  function storageAdapter(name) {
    const memory = new Map();
    let nativeStore = null;
    try { nativeStore = window[name]; } catch {}
    return {
      getItem(key) { try { const value = nativeStore?.getItem(key); return value ?? memory.get(key) ?? null; } catch { return memory.get(key) ?? null; } },
      setItem(key, value) { const text = String(value); memory.set(key, text); try { nativeStore?.setItem(key, text); } catch {} },
      removeItem(key) { memory.delete(key); try { nativeStore?.removeItem(key); } catch {} }
    };
  }
  const localStorage = storageAdapter("localStorage");
  const sessionStorage = storageAdapter("sessionStorage");
  let view = "home";
  let user = null;
  let activeQuiz = null;
  let lastResult = null;
  let reportData = null;
  let reportLoading = false;
  let reportFilter = "";
  let teacherGateTab = "create";
  let studentGateTab = "join";
  let modalRole = "student";
  let toastTimer = null;
  let quizTimer = null;
  let blurTimer = null;
  let pendingExamId = null;

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const tests = () => window.BBJM_TESTS || [];
  const byId = (id) => tests().find((test) => test.id === id);
  const authToken = () => localStorage.getItem("bbjm-auth-token") || "";
  const guestAttempts = () => { try { return JSON.parse(localStorage.getItem("bbjm-guest-attempts") || "[]"); } catch { return []; } };
  const allAttempts = () => user?.role === "student" ? (user.attempts || []) : user?.role === "teacher" ? [] : guestAttempts();

  function staticStore() {
    try {
      const value = JSON.parse(localStorage.getItem("bbjm-static-db-v1") || "null");
      return value && Array.isArray(value.classes) ? value : { classes: [] };
    } catch { return { classes: [] }; }
  }

  function staticSave(store) { localStorage.setItem("bbjm-static-db-v1", JSON.stringify(store)); }
  function staticSessions() {
    try { return JSON.parse(localStorage.getItem("bbjm-static-sessions-v1") || "{}"); }
    catch { return {}; }
  }
  function staticClass(item) { return { id: item.id, name: item.name, code: item.code, createdAt: item.createdAt }; }
  function staticKey(prefix) {
    const chars = "0123456789ABCDEF";
    let suffix = "";
    for (let i = 0; i < 8; i += 1) suffix += chars[Math.floor(Math.random() * chars.length)];
    return `${prefix}-${suffix}`;
  }

  async function staticRequest(path, options = {}) {
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : {};
    const store = staticStore();
    const token = authToken();
    const sessions = staticSessions();
    const session = token ? sessions[token] : null;
    const getClass = (code) => store.classes.find((item) => item.code === String(code || "").trim().toUpperCase());
    const getClassByName = (name) => {
      const normalized = String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase("kk");
      const matches = store.classes.filter((item) => item.name.trim().replace(/\s+/g, " ").toLocaleLowerCase("kk") === normalized);
      return matches.length === 1 ? matches[0] : null;
    };
    const getSessionClass = () => store.classes.find((item) => item.id === session?.classId);
    const newSession = (value) => {
      const newToken = staticKey("SESSION");
      sessions[newToken] = value;
      localStorage.setItem("bbjm-static-sessions-v1", JSON.stringify(sessions));
      return newToken;
    };

    if (method === "GET" && path === "/api/status") return { ok: true, title: "ББЖМ Smart", tests: tests().length, questionsPerTest: 15 };
    if (method === "POST" && path === "/api/classes") {
      const teacherName = String(body.teacherName || "").trim().replace(/\s+/g, " ").slice(0, 60);
      const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 48);
      if (teacherName.length < 2 || name.length < 2) throw new Error("Мұғалімнің аты мен сынып атауын толық жазыңыз.");
      if (store.classes.some((existing) => existing.name.toLocaleLowerCase("kk") === name.toLocaleLowerCase("kk"))) throw new Error("Бұл сынып атауы бар. Атауына мұғалімнің тегін немесе мектепті қосыңыз.");
      let code;
      do { code = `BB-${staticKey("").slice(1)}`; } while (getClass(code));
      const teacherKey = staticKey("USTAZ");
      const item = { id: staticKey("CLASS"), name, code, teacherName, teacherKey, createdAt: new Date().toISOString(), students: [] };
      store.classes.push(item); staticSave(store);
      return { token: newSession({ role: "teacher", classId: item.id }), teacherKey, class: staticClass(item) };
    }
    if (method === "POST" && path === "/api/students/join") {
      const className = String(body.className || body.class || "").trim().replace(/\s+/g, " ").slice(0, 48);
      const nickname = String(body.name || body.studentName || body.nickname || "").trim().replace(/\s+/g, " ").slice(0, 60);
      const item = className ? getClassByName(className) : getClass(body.code);
      if (!item) throw new Error("Сынып табылмады. Сынып атауын мұғалімнен нақтылап алыңыз.");
      if (nickname.length < 2) throw new Error("Аты-жөніңізді толық жазыңыз.");
      let student = item.students.find((person) => String(person.nickname || person.name || "").toLocaleLowerCase("kk") === nickname.toLocaleLowerCase("kk"));
      if (!student) {
        student = { id: staticKey("STUDENT"), nickname, createdAt: new Date().toISOString(), attempts: [], integrityEvents: [] };
        item.students.push(student);
      }
      staticSave(store);
      return { token: newSession({ role: "student", classId: item.id, studentId: student.id }), class: staticClass(item), student: { id: student.id, nickname: student.nickname || student.name }, attempts: student.attempts || [] };
    }
    if (method === "POST" && path === "/api/login") {
      const item = getClass(body.code);
      const key = String(body.key || "").trim().toUpperCase();
      if (body.role === "teacher") {
        const classroom = body.code ? item : store.classes.find((entry) => entry.teacherKey === key);
        if (!classroom || key !== classroom.teacherKey) throw new Error("Мұғалім коды сәйкес келмеді.");
        return { token: newSession({ role: "teacher", classId: classroom.id }), class: staticClass(classroom), teacherName: classroom.teacherName };
      }
      if (body.role === "student") {
        const classroom = body.className ? getClassByName(body.className) : item;
        const nickname = String(body.nickname || body.name || "").trim();
        const student = classroom?.students.find((person) => String(person.nickname || person.name || "").toLocaleLowerCase("kk") === nickname.toLocaleLowerCase("kk"));
        if (!student || student.key && key !== student.key) throw new Error("Сынып немесе оқушының аты сәйкес келмеді.");
        return { token: newSession({ role: "student", classId: classroom.id, studentId: student.id }), class: staticClass(classroom), student: { id: student.id, nickname: student.nickname || student.name }, attempts: student.attempts || [] };
      }
      throw new Error("Кіру түрін таңдаңыз.");
    }
    if (method === "GET" && path === "/api/me") {
      const item = getSessionClass();
      if (!session || !item) throw new Error("Қайта кіріңіз.");
      if (session.role === "teacher") return { role: "teacher", class: staticClass(item), teacherName: item.teacherName };
      const student = item.students.find((person) => person.id === session.studentId);
      if (!student) throw new Error("Оқушы профилі табылмады.");
      return { role: "student", class: staticClass(item), student: { id: student.id, nickname: student.nickname }, attempts: student.attempts };
    }
    if (method === "POST" && path === "/api/focus-loss") {
      const item = getSessionClass();
      const student = item?.students.find((person) => person.id === session?.studentId);
      if (!student || session?.role !== "student") throw new Error("Үзілісті тіркеу үшін оқушы болып кіріңіз.");
      if (!byId(body.testId) || !body.sessionId || !body.event?.id) throw new Error("Үзіліс деректері жарамсыз.");
      student.integrityEvents ||= [];
      if (!student.integrityEvents.some((event) => event.id === body.event.id)) student.integrityEvents.push({ ...body.event, sessionId: body.sessionId, testId: body.testId });
      student.integrityEvents = student.integrityEvents.slice(-200); staticSave(store);
      return { saved: true };
    }
    if (method === "POST" && path === "/api/attempts") {
      const item = getSessionClass();
      const student = item?.students.find((person) => person.id === session?.studentId);
      const test = byId(body.testId);
      if (!student || session?.role !== "student") throw new Error("Нәтижені сақтау үшін оқушы болып кіріңіз.");
      if (!test || !Array.isArray(body.answers)) throw new Error("Тест деректері жарамсыз.");
      const correctById = new Map(test.questions.map((question, index) => [`${test.id}-${index + 1}`, question]));
      const answers = body.answers.slice(0, 15).flatMap((row) => {
        const question = correctById.get(row.questionId);
        const selected = row.selected === null ? null : Number(row.selected);
        return question && (selected === null || Number.isInteger(selected) && selected >= 0 && selected <= 3)
          ? [{ questionId: row.questionId, selected, correct: question.correct, skill: question.skill }] : [];
      });
      const stored = (student.integrityEvents || []).filter((event) => event.sessionId === body.sessionId);
      const submitted = Array.isArray(body.focusLosses) ? body.focusLosses.filter((event) => event?.id).map((event) => ({ ...event, sessionId: body.sessionId, testId: test.id })) : [];
      const focusLosses = [...new Map([...stored, ...submitted].map((event) => [event.id, event])).values()].slice(-20);
      const score = answers.reduce((sum, row) => sum + (row.selected === row.correct ? 1 : 0), 0);
      const attempt = { id: staticKey("TRY"), testId: test.id, testTitle: test.title, score, total: test.questions.length, percent: Math.round(score / test.questions.length * 100), answers, elapsedSeconds: Math.min(1800, Math.max(0, Number(body.elapsedSeconds) || 0)), focusLossCount: focusLosses.length, focusLosses, submittedAt: new Date().toISOString() };
      student.attempts.push(attempt);
      student.integrityEvents = (student.integrityEvents || []).filter((event) => event.sessionId !== body.sessionId);
      staticSave(store);
      return { attempt };
    }
    if (method === "GET" && path === "/api/teacher/report") {
      const item = getSessionClass();
      if (!session || session.role !== "teacher" || !item) throw new Error("Мұғалім кілтімен кіріңіз.");
      const students = item.students.map((student) => ({ id: student.id, nickname: student.nickname, createdAt: student.createdAt, attempts: student.attempts, openFocusLossCount: student.integrityEvents?.length || 0 }));
      const attempts = students.flatMap((student) => student.attempts.map((attempt) => ({ ...attempt, nickname: student.nickname, studentId: student.id }))).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
      return { class: staticClass(item), teacherName: item.teacherName, students, attempts, average: attempts.length ? Math.round(attempts.reduce((sum, attempt) => sum + attempt.percent, 0) / attempts.length) : null };
    }
    throw new Error("Сұралған бағыт табылмады.");
  }

  async function request(path, options = {}) {
    if (window.BBJM_STATIC_MODE) return staticRequest(path, options);
    const response = await fetch(`${apiBase}${path}`, {
      ...options,
      headers: { "Content-Type": "application/json", ...(authToken() ? { Authorization: `Bearer ${authToken()}` } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Сұрау орындалмады.");
    return data;
  }

  function notify(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 3000);
  }

  function accountHTML() {
    if (!user) return `<button class="button outline small" data-action="choose-login">Кіру</button>`;
    const title = user.role === "teacher" ? user.teacherName : user.student?.nickname;
    const role = user.role === "teacher" ? "Мұғалім" : "Оқушы";
    return `<span class="account-name" title="${esc(title)}">${esc(title)} · ${role}</span><span class="account-avatar">${esc((title || "Б").slice(0, 1).toLocaleUpperCase("kk"))}</span><button class="button ghost small" data-action="logout" aria-label="Жүйеден шығу">Шығу</button>`;
  }

  function setView(next) {
    view = next;
    document.querySelectorAll(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.view === next));
    document.getElementById("main-nav")?.classList.remove("open");
    document.getElementById("menu-toggle")?.setAttribute("aria-expanded", "false");
    render();
    main.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function getTestProgress(testId) {
    return allAttempts().filter((attempt) => attempt.testId === testId);
  }

  function renderHome() {
    const attempts = allAttempts();
    const recent = [...attempts].sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt))).slice(0, 3);
    const average = attempts.length ? Math.round(attempts.reduce((sum, attempt) => sum + (attempt.percent || 0), 0) / attempts.length) : null;
    const identity = user?.role === "student"
      ? `<div class="notice" style="margin-top:18px"><strong>${esc(user.class?.name || "Сынып")}</strong> тобына қосылдыңыз. Тест нәтижелеріңіз осы профильде сақталып, мұғалім кабинетінде көрінеді.</div>`
      : user?.role === "teacher"
        ? `<div class="notice" style="margin-top:18px">Сіз <strong>${esc(user.class?.name || "сынып")}</strong> сыныбының мұғалімісіз. Оқушы нәтижелерін мұғалім кабинетінен көресіз.</div>` : "";
    return `
      <div class="page-shell">
        <section class="hero">
          <div class="hero-copy">
            <div class="eyebrow">9-сынып · қазақ тілі</div>
            <h1>Мәтінді түсін.<br><span>Ойыңды дәлелде.</span></h1>
            <p>ББЖМ оқу сауаттылығына арналған толық тренажер: екі мәтін, 15 тапсырма және қателеріңді түсіндіретін жеке талдау.</p>
            <div class="hero-actions">
              <button class="button primary" data-action="go-practice">Жаттығуды бастау <span aria-hidden="true">↗</span></button>
              <button class="button outline" data-action="open-student">Сыныпқа қосылу</button>
            </div>
            ${identity}
          </div>
          <div class="hero-art" aria-label="Кітап ұстаған робот бейнесі" role="img">
            <div class="orbit"></div><div class="orbit two"></div><span class="spark s1">✦</span><span class="spark s2">✧</span>
            <div class="mascot"><div class="mascot-shadow"></div><div class="robot-antenna"></div><div class="robot-ear left"></div><div class="robot-ear right"></div><div class="robot-head"><div class="robot-eyes"><span class="robot-eye"></span><span class="robot-eye"></span></div><div class="robot-smile"></div></div><div class="robot-arm left"></div><div class="robot-arm right"></div><div class="robot-body"></div><div class="robot-book"><span class="book-page left"></span><span class="book-page right"></span></div></div>
          </div>
        </section>

        <section class="stats-row" aria-label="Тренажер көрсеткіштері">
          <div class="stat-card"><span class="stat-icon">◎</span><div><strong>${tests().length} нұсқа</strong><span>әрқайсысында 2 мәтін</span></div></div>
          <div class="stat-card"><span class="stat-icon">▤</span><div><strong>${tests().length * 15} тапсырма</strong><span>4 жауап нұсқасы</span></div></div>
          <div class="stat-card"><span class="stat-icon">◷</span><div><strong>30 минут</strong><span>толық сынаққа</span></div></div>
          <div class="stat-card"><span class="stat-icon">↗</span><div><strong>${average === null ? "—" : `${average}%`}</strong><span>${attempts.length ? `${attempts.length} талпыныс` : "нәтижеңіз осында"}</span></div></div>
        </section>

        <section class="section-heading"><div><h2>Қалай дайындаламыз?</h2><p>Тек дұрыс жауапты табу емес — мәтіндегі дәлелді көріп, ойды түсіндіру.</p></div><span class="pill purple">ОҚУ САУАТТЫЛЫҒЫ</span></section>
        <section class="feature-grid">
          <article class="feature-card"><span class="feature-icon">⌕</span><h3>Мәтіннен дәлел тап</h3><p>Негізгі ойды, нақты ақпаратты және автордың мақсатын анықта.</p></article>
          <article class="feature-card"><span class="feature-icon">↗</span><h3>Жасырын байланысты байқа</h3><p>Себеп пен салдарды салыстыр. Кейіпкер әрекетін мәтіндегі белгімен негізде.</p></article>
          <article class="feature-card"><span class="feature-icon">✧</span><h3>Қатеңнен үйрен</h3><p>Нәтиже дағдылар бойынша бөлінеді. Қиын тақырыпқа бірден қайта орал.</p></article>
        </section>

        <section class="section-heading"><div><h2>Соңғы нәтижелер</h2><p>${attempts.length ? "Өзгерісті талпыныстар бойынша бақыла." : "Алғашқы нұсқадан баста — нәтижең осында сақталады."}</p></div><button class="button soft small" data-action="go-practice">Барлық нұсқаға өту</button></section>
        ${recent.length ? `<section class="test-grid">${recent.map((attempt) => {
          const test = byId(attempt.testId);
          return `<article class="test-card ${test?.color || "violet"}"><span class="test-number">${esc(test?.id?.replace("n", "") || "✓")}</span><h3>${esc(attempt.testTitle || test?.title || "Жаттығу")}</h3><p>${new Date(attempt.submittedAt).toLocaleDateString("kk-KZ", { day: "numeric", month: "long" })}</p><div class="test-meta"><span class="pill">${attempt.score}/${attempt.total} дұрыс</span><span class="pill green">${attempt.percent}%</span></div><button class="button outline small" data-action="repeat-test" data-test="${esc(attempt.testId)}">Қайта орындау</button></article>`;
        }).join("")}</section>` : `<section class="empty-card"><div class="empty-icon">✦</div><h3>Әзірге нәтиже жоқ</h3><p>Үйрену режимінде жауаптарды бірден талда немесе 30 минуттық толық сынақтан өтіп көр.</p><button class="button primary" data-action="go-practice">Бірінші нұсқаны бастау</button></section>`}
      </div>`;
  }

  function renderPractice() {
    const attempts = allAttempts();
    const skills = [...new Set(tests().flatMap((test) => test.questions.map((q) => q.skill)))];
    return `<div class="page-shell">
      <div class="page-head"><div><div class="eyebrow">ДАЙЫНДЫҚ ЖОСПАРЫ</div><h1 class="page-title">Оқу сауаттылығы тренажері</h1><p class="lead">${tests().length} толық нұсқа. Әр нұсқада екі мәтін және 15 біржауапты тапсырма бар. Нақты сынаққа ұқсатып орында немесе үйрену режимінде бірден кері байланыс ал.</p></div><span class="pill purple">${tests().length * 15} тапсырма · қазақша</span></div>
      <section class="practice-intro"><div><h2>Алдымен өзің таңда</h2><p>Толық сынақта уақыт жүреді, түсіндірме соңында ашылады. Үйрену режимінде әр жауаптан кейін қысқа талдау беріледі.</p></div><div class="practice-bubble">15</div></section>
      <div class="section-heading" style="margin-top:27px"><div><h2>Толық нұсқалар</h2><p>Әр нұсқа — жеке 30 минуттық сынақ.</p></div></div>
      <section class="test-grid">${tests().map((test, i) => {
        const tries = attempts.filter((attempt) => attempt.testId === test.id);
        const best = tries.length ? Math.max(...tries.map((attempt) => attempt.percent || 0)) : null;
        return `<article class="test-card ${test.color}"><span class="test-number">${String(i + 1).padStart(2, "0")}</span><h3>${esc(test.title)}</h3><p>${esc(test.subtitle)}</p><div class="test-meta"><span class="pill">2 мәтін</span><span class="pill">15 сұрақ</span><span class="pill">30 мин</span></div>${best !== null ? `<div class="test-progress"><progress class="progress-native" value="${best}" max="100" aria-label="Ең жақсы нәтиже ${best}%"></progress></div><div class="tiny muted" style="margin:-8px 0 14px">Ең жақсы нәтиже: ${best}% · ${tries.length} рет орындалды</div>` : ""}<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><button class="button primary small" data-action="start-test" data-test="${test.id}" data-mode="exam">Толық сынақ</button><button class="button soft small" data-action="start-test" data-test="${test.id}" data-mode="study">Үйрену режимі</button></div></article>`;
      }).join("")}</section>
      ${window.BBJM_STATIC_MODE ? `<div class="notice static-mode-note"><strong>GitHub Pages режимі:</strong> нәтижелер осы браузерде ғана сақталады. Оқушы телефонында жасалған нәтижелер мұғалімнің басқа құрылғысына автоматты жіберілмейді.</div>` : ""}
      <div class="section-heading"><div><h2>Тексерілетін дағдылар</h2><p>Әр нұсқада мәтінді түсінуден бастап дәлелмен қорытынды жасауға дейінгі тапсырмалар бар.</p></div></div>
      <div class="skill-tags">${skills.map((skill) => `<span class="skill-tag">${esc(skill)}</span>`).join("")}</div>
      ${attempts.length ? `<div class="section-heading"><div><h2>Қате кеткен дағдыны қайталау</h2><p>Нәтижелерден әлсіз тұсты таңдап, соған арналған қысқа жинақпен жаттық.</p></div></div>${renderFocusButtons(attempts)}` : ""}
      <div class="notice" style="margin-top:28px"><strong>Ескерту:</strong> бұл — дайындық тренажері. Ресми тест тапсырмалары жарияланбайды; мұндағы мәтіндер мен сұрақтар өздігінен құрастырылған, формат пен дағдылар ресми ашық материалдарға сүйеніп жасалған. Толық сынақ пен үзіліс есебі үшін алдымен сыныпқа оқушы болып қосыл; үйрену режимін есептік жазбасыз орындауға болады.</div>
    </div>`;
  }

  function renderFocusButtons(attempts) {
    const misses = new Map();
    attempts.forEach((attempt) => (attempt.answers || []).forEach((answer) => {
      if (answer.selected !== answer.correct) misses.set(answer.skill, (misses.get(answer.skill) || 0) + 1);
    }));
    const top = [...misses].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (!top.length) return `<div class="empty-card"><h3>Жақсы нәтиже!</h3><p>Тіркелген сынақтарда қате жауап жоқ. Келесі нұсқаға өтіп, дағдыларыңды бекіт.</p></div>`;
    return `<div class="recommend-grid">${top.map(([skill, count]) => `<article class="recommend-card"><strong>${esc(skill)}</strong><p>${count} жауапты қайта қарап, осы дағдыны бекіт.</p><button class="button soft small" style="margin-top:12px" data-action="focus-skill" data-skill="${esc(skill)}">Жаттығуды ашу ↗</button></article>`).join("")}</div>`;
  }

  function startTest(testId, mode = "exam") {
    const test = byId(testId);
    if (!test) return notify("Бұл нұсқа табылмады.");
    if (mode === "exam" && user?.role !== "student") {
      if (user?.role === "teacher") return notify("Толық сынақ оқушы кабинетінде ғана ашылады.");
      pendingExamId = testId;
      showStudentModal("join");
      return;
    }
    activeQuiz = {
      title: test.title, mode, testId: test.id, sessionId: newId(), startedAt: Date.now(), deadline: mode === "exam" ? Date.now() + 30 * 60 * 1000 : null,
      items: test.questions.map((q, index) => ({ test, q, id: `${test.id}-${index + 1}`, passageIndex: index < 8 ? 0 : 1 })),
      answers: Array(test.questions.length).fill(null), index: 0, passageIndex: 0, focus: false,
      integrity: { switches: 0, locked: false, events: [] }
    };
    activeQuiz.passageIndex = activeQuiz.items[0]?.passageIndex || 0;
    persistQuizSession();
    setView("quiz");
    if (mode === "exam") runTimer();
  }

  function startFocus(skill) {
    const items = [];
    tests().forEach((test) => test.questions.forEach((q, index) => {
      if (q.skill === skill) items.push({ test, q, id: `${test.id}-${index + 1}`, passageIndex: index < 8 ? 0 : 1 });
    }));
    if (!items.length) return notify("Бұл дағдыға арналған тапсырма табылмады.");
    activeQuiz = { title: skill, mode: "study", testId: null, startedAt: Date.now(), deadline: null, items, answers: Array(items.length).fill(null), index: 0, passageIndex: items[0].passageIndex, focus: true };
    sessionStorage.removeItem("bbjm-active-quiz");
    setView("quiz");
  }

  function persistQuizSession() {
    if (!activeQuiz || activeQuiz.focus) return;
    sessionStorage.setItem("bbjm-active-quiz", JSON.stringify({ testId: activeQuiz.testId, sessionId: activeQuiz.sessionId, mode: activeQuiz.mode, startedAt: activeQuiz.startedAt, deadline: activeQuiz.deadline, answers: activeQuiz.answers, index: activeQuiz.index, integrity: activeQuiz.integrity }));
  }

  function recordFocusLoss(reason) {
    if (!activeQuiz || activeQuiz.mode !== "exam" || activeQuiz.integrity?.locked) return;
    if (!activeQuiz.integrity) activeQuiz.integrity = { switches: 0, locked: false, events: [] };
    activeQuiz.integrity.switches += 1;
    const incident = { id: newId(), at: new Date().toISOString(), reason };
    activeQuiz.integrity.events.push(incident);
    activeQuiz.integrity.events = activeQuiz.integrity.events.slice(-20);
    activeQuiz.integrity.locked = true;
    persistQuizSession();
    syncIntegrityCover();
    if (user?.role === "student" && activeQuiz.testId) {
      request("/api/focus-loss", { method: "POST", keepalive: true, body: JSON.stringify({ testId: activeQuiz.testId, sessionId: activeQuiz.sessionId, event: incident }) }).catch(() => {});
    }
  }

  function syncIntegrityCover() {
    const cover = document.getElementById("integrity-cover");
    if (!cover) return;
    const exam = activeQuiz?.mode === "exam";
    const locked = Boolean(exam && activeQuiz.integrity?.locked);
    document.body.classList.toggle("secure-exam", exam);
    document.body.classList.toggle("integrity-locked", locked);
    cover.hidden = !locked;
  }

  function resumeAfterFocusLoss() {
    if (!activeQuiz || activeQuiz.mode !== "exam" || document.visibilityState === "hidden") return;
    activeQuiz.integrity ||= { switches: 0, locked: false, events: [] };
    activeQuiz.integrity.locked = false;
    persistQuizSession();
    syncIntegrityCover();
    notify("Сынақ жалғасып жатыр. Үзіліс мұғалім есебіне сақталды.");
  }

  function restoreQuiz() {
    try {
      const saved = JSON.parse(sessionStorage.getItem("bbjm-active-quiz") || "null");
      const test = saved && byId(saved.testId);
      if (!test || !Array.isArray(saved.answers) || saved.answers.length !== test.questions.length) return null;
      const expired = saved.mode === "exam" && saved.deadline <= Date.now();
      return { title: test.title, mode: saved.mode, testId: test.id, sessionId: saved.sessionId || newId(), startedAt: saved.startedAt, deadline: saved.deadline, items: test.questions.map((q, index) => ({ test, q, id: `${test.id}-${index + 1}`, passageIndex: index < 8 ? 0 : 1 })), answers: saved.answers, index: Math.max(0, Math.min(saved.index || 0, 14)), passageIndex: (saved.index || 0) < 8 ? 0 : 1, focus: false, integrity: saved.integrity || { switches: 0, locked: false, events: [] }, expired };
    } catch { return null; }
  }

  function runTimer() {
    clearInterval(quizTimer);
    quizTimer = setInterval(() => {
      if (!activeQuiz || activeQuiz.mode !== "exam") return clearInterval(quizTimer);
      const left = activeQuiz.deadline - Date.now();
      const timer = document.querySelector(".timer");
      if (timer) {
        timer.textContent = `◷  ${formatTime(left)}`;
        timer.classList.toggle("warning", left < 5 * 60 * 1000);
      }
      if (left <= 0) {
        clearInterval(quizTimer);
        finishQuiz(true);
      }
    }, 1000);
  }

  function formatTime(milliseconds) {
    const total = Math.max(0, Math.ceil(milliseconds / 1000));
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  }

  function renderPassagePane() {
    const item = activeQuiz.items[activeQuiz.index];
    const test = item.test;
    const selected = Math.min(activeQuiz.passageIndex, test.passages.length - 1);
    return `<div class="side-card reading-pane"><div class="reading-tabs">${test.passages.map((passage, index) => `<button class="reading-tab ${index === selected ? "active" : ""}" data-action="select-passage" data-index="${index}">Мәтін ${index + 1}</button>`).join("")}</div><span class="text-type">${esc(test.passages[selected].type)}</span><h4>${esc(test.passages[selected].title)}</h4>${test.passages[selected].body.map((paragraph) => `<p>${esc(paragraph)}</p>`).join("")}${test.passages[selected].table ? renderDataTable(test.passages[selected].table) : ""}</div>`;
  }

  function renderDataTable(table) {
    return `<div class="data-table-card"><strong>${esc(table.caption)}</strong><table class="mini-table"><thead><tr>${table.headers.map((cell) => `<th>${esc(cell)}</th>`).join("")}</tr></thead><tbody>${table.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  function renderQuiz() {
    if (!activeQuiz) return `<div class="page-shell"><div class="empty-card"><h3>Белсенді сынақ жоқ</h3><p>Нұсқалардың бірін таңдаңыз.</p><button class="button primary" data-action="go-practice">Тренажерге өту</button></div></div>`;
    const item = activeQuiz.items[activeQuiz.index];
    const q = item.q;
    const selected = activeQuiz.answers[activeQuiz.index];
    const isStudy = activeQuiz.mode === "study";
    const progress = Math.round((activeQuiz.answers.filter((answer) => answer !== null).length / activeQuiz.items.length) * 100);
    const feedback = isStudy && selected !== null ? `<div class="feedback ${selected === q.correct ? "good" : "bad"}"><strong>${selected === q.correct ? "Дұрыс!" : "Қайта ойлан."}</strong>${esc(q.explanation)}</div>` : "";
    const answerMarkup = q.options.map((option, index) => {
      const state = isStudy && selected !== null ? (index === q.correct ? "correct" : selected === index ? "incorrect" : "") : selected === index ? "selected" : "";
      return `<button class="answer-option ${state}" data-action="answer" data-index="${index}" ${isStudy && selected !== null ? "" : ""}><span class="answer-letter">${labels[index]}</span><span>${esc(option)}</span></button>`;
    }).join("");
    return `<div class="page-shell">
      <div class="page-head"><div><button class="back-link" data-action="exit-quiz">← Нұсқаларға қайту</button><h1 class="page-title" style="font-size:27px;margin-top:8px">${esc(activeQuiz.title)}</h1><p class="lead">${activeQuiz.focus ? "Дағдыны бекіту · жауаптан кейін түсіндірме беріледі" : isStudy ? "Үйрену режимі · жауапты бірден талда" : "Толық сынақ · нәтижені соңында көресің"}</p></div><span class="pill ${isStudy ? "green" : "purple"}">${isStudy ? "ҮЙРЕНУ" : "СЫНАҚ"}</span></div>
      <div class="quiz-layout"><section class="quiz-main">
        <div class="quiz-top"><span class="pill">${esc(q.skill)} · ${esc(q.level)}</span>${isStudy ? `<span class="pill green">Түсіндірме қосулы</span>` : `<span class="timer">◷  ${formatTime(activeQuiz.deadline - Date.now())}</span>`}</div>
        <div class="quiz-track"><span style="width:${progress}%"></span></div>
        <div class="question-head"><span>${String(activeQuiz.index + 1).padStart(2, "0")} / ${activeQuiz.items.length}</span><span>·</span><span>Бір дұрыс жауапты таңда</span></div>
        <h2 class="question-text">${esc(q.prompt)}</h2>
        <div class="answer-list">${answerMarkup}</div>
        ${feedback}
        <div class="quiz-bottom"><button class="button outline small" data-action="previous" ${activeQuiz.index === 0 ? "disabled" : ""}>← Алдыңғы</button><div class="question-dots">${activeQuiz.items.map((_, index) => `<button class="question-dot ${index === activeQuiz.index ? "current" : activeQuiz.answers[index] !== null ? "done" : ""}" data-action="jump" data-index="${index}" aria-label="${index + 1}-сұрақ">${index + 1}</button>`).join("")}</div>${activeQuiz.index === activeQuiz.items.length - 1 ? `<button class="button primary small" data-action="finish">Нәтижені көру</button>` : `<button class="button primary small" data-action="next">Келесі →</button>`}</div>
      </section><aside class="quiz-side">${renderPassagePane()}<div class="side-card"><h3>Оқу тәсілі</h3><p>Жауапты белгілеу үшін мәтіндегі нақты тірек сөзді немесе сөйлемді тауып көр. Соңғы сұрақ мәтіндерді салыстыруды сұрауы мүмкін.</p></div><div class="side-card"><h3>Прогресс</h3><p><strong>${activeQuiz.answers.filter((a) => a !== null).length}</strong> / ${activeQuiz.items.length} жауап берілді${!isStudy ? " · жауаптарды соңына дейін өзгерте аласың" : ""}</p></div></aside></div>
      ${!isStudy ? `<div class="integrity-notice"><strong>Сынақ қорғанысы қосулы.</strong> Басқа қолданбаға немесе бетке ауыссаңыз, тапсырма қара экранмен жабылып, үзіліс мұғалім есебіне белгіленеді. Уақыт жүре береді.</div>` : ""}
    </div>`;
  }

  function renderResult() {
    if (!lastResult) return `<div class="page-shell"><div class="empty-card"><h3>Нәтиже табылмады</h3><button class="button primary" data-action="go-practice">Тренажерге өту</button></div></div>`;
    const { title, rows, score, total, percent } = lastResult;
    const misses = rows.filter((row) => row.selected !== row.correct);
    const skills = [...new Set(rows.map((row) => row.skill))].map((skill) => {
      const all = rows.filter((row) => row.skill === skill);
      const correct = all.filter((row) => row.selected === row.correct).length;
      return { skill, correct, total: all.length, percent: Math.round(correct / all.length * 100) };
    }).sort((a, b) => a.percent - b.percent);
    const msg = percent >= 80 ? "Өте жақсы!" : percent >= 60 ? "Жақсы қарқын!" : "Қайта жаттығуға мүмкіндік бар.";
    return `<div class="page-shell"><div class="page-head"><div><div class="eyebrow">НӘТИЖЕ ЖӘНЕ ТАЛДАУ</div><h1 class="page-title">${esc(title)}</h1><p class="lead">Әр қате бойынша түсіндірмені қарап, қай дағдыны бекіту керегін таңда.</p></div><button class="button outline small" data-action="go-practice">Басқа нұсқаны таңдау</button></div>
      <section class="result-hero"><div class="score-ring" style="--score:${percent}%"><strong>${percent}%</strong></div><div><h2>${msg}</h2><p>${misses.length ? `${misses.length} тапсырманы қайта қарасаң, келесі нәтижең өседі.` : "Барлық сұрақ дұрыс. Келесі нұсқамен біліміңді тексер."}</p></div><div class="result-score-text"><strong>${score}/${total}</strong><span>дұрыс жауап</span></div></section>
      <div class="section-heading"><div><h2>Дағдылар бойынша нәтиже</h2><p>Төменірек нәтиже шыққан дағдыға қайта орал.</p></div></div>
      <section class="side-card skill-list">${skills.map((item) => `<div><div class="skill-row"><strong>${esc(item.skill)}</strong><span>${item.correct}/${item.total} · ${item.percent}%</span></div><div class="skill-bar"><span data-width="${item.percent}"></span></div></div>`).join("")}</section>
      ${misses.length ? `<div class="section-heading"><div><h2>Қате және жауапсыз сұрақтар</h2><p>Түсіндірме мәтіндегі дәлелге сүйенеді.</p></div></div><section class="review-list">${misses.map((row) => `<article class="review-item"><span class="pill">${esc(row.skill)}</span><h4>${esc(row.prompt)}</h4><p><b>Сенің жауабың:</b> ${row.selected === null ? "жауап берілмеді" : `${labels[row.selected]}. ${esc(row.options[row.selected])}`}</p><p><b>Дұрыс жауап:</b> ${labels[row.correct]}. ${esc(row.options[row.correct])}</p><p>${esc(row.explanation)}</p></article>`).join("")}</section><div class="section-heading"><div><h2>Smart көмекші ұсынады</h2><p>Қате дағдылар бір топқа жинақталды.</p></div></div><section class="recommend-grid">${skills.filter((skill) => skill.percent < 100).slice(0, 3).map((item) => `<article class="recommend-card"><strong>${esc(item.skill)}</strong><p>Осы дағды бойынша ${item.total - item.correct} қатеңді қайталап, жаңа мысалдармен бекіт.</p><button class="button soft small" style="margin-top:12px" data-action="focus-skill" data-skill="${esc(item.skill)}">Тақырыпты бекіту ↗</button></article>`).join("")}</section>` : `<div class="section-heading"><div><h2>Барлығы дұрыс орындалды</h2><p>Келесі нұсқада басқа мәтін түрлері мен дағдыларды байқап көр.</p></div></div>`}
      <div class="hero-actions" style="margin-top:30px"><button class="button primary" data-action="repeat-test" data-test="${esc(lastResult.testId || "n1")}">Қайта орындау</button><button class="button outline" data-action="go-home">Басты бетке</button></div>
    </div>`;
  }

  function teacherGate() {
    const create = teacherGateTab === "create";
    return `<div class="page-shell"><div class="page-head"><div><div class="eyebrow">МҰҒАЛІМГЕ АРНАЛҒАН КАБИНЕТ</div><h1 class="page-title">Сыныпты бір кодпен басқар</h1><p class="lead">Оқушылар аты-жөні мен сынып атауын енгізіп кіреді. Мұғалім кабинеті бір ғана жеке кодпен қорғалады.</p></div></div>
      ${window.BBJM_STATIC_MODE ? `<div class="notice static-mode-note"><strong>GitHub Pages режимі:</strong> аккаунттар мен нәтижелер осы браузерде ғана сақталады. Телефон мен компьютер арасында ортақ синхрондау жоқ.</div>` : ""}
      <section class="teacher-gate"><div class="teacher-gate-side"><div><span class="pill" style="color:#fff;background:rgba(255,255,255,.14)">МҰҒАЛІМ КАБИНЕТІ</span><h2>Сыныптың ілгерілеуі бір жерде.</h2><p>Әр талпыныс пен оқу дағдысы есепке жиналады.</p></div><div class="gate-illustration">◫</div></div><div class="teacher-gate-form"><div class="form-tabs"><button class="form-tab ${create ? "active" : ""}" data-action="teacher-tab" data-tab="create">Жаңа сынып</button><button class="form-tab ${!create ? "active" : ""}" data-action="teacher-tab" data-tab="login">Кіру</button></div>${create ? `<h2>Сынып ашу</h2><p>Сынып пен мұғалім атын енгізіңіз. Сізге бір кіру коды беріледі.</p><form data-form="teacher-create"><div class="field-wrap"><label for="teacher-name">Мұғалімнің аты-жөні</label><input class="field" id="teacher-name" name="teacherName" autocomplete="name" placeholder="Мысалы, Айгүл Қасымова" required minlength="2" maxlength="60"></div><div class="field-wrap"><label for="class-name">Сынып атауы</label>${classSelect("class-name", "name")}</div><div class="form-error" id="teacher-error"></div><button class="button primary full" type="submit">Сынып ашу</button></form>` : `<h2>Мұғалім болып кіру</h2><p>Сақтап қойған бір мұғалім кодын енгізіңіз.</p><form data-form="teacher-login"><div class="field-wrap"><label for="teacher-key">Мұғалімнің кіру коды</label><input class="field" id="teacher-key" name="key" placeholder="USTAZ-XXXXXXXX" required autocomplete="off"></div><div class="form-error" id="teacher-error"></div><button class="button primary full" type="submit">Кабинетке кіру</button></form>`}</div></section>
      <div class="info-list"><div class="info-row"><span class="info-check">✓</span><span>Оқушыға жеке кілт берілмейді: аты-жөні мен сыныбы жеткілікті.</span></div><div class="info-row"><span class="info-check">✓</span><span>Мұғалімге тек бір кіру коды беріледі.</span></div><div class="info-row"><span class="info-check">✓</span><span>Есепті CSV ретінде жүктеуге немесе PDF етіп сақтауға болады.</span></div></div>
    </div>`;
  }

  function renderTeacherReport() {
    if (reportLoading && !reportData) return `<div class="page-shell"><div class="loading">Есеп жүктеліп жатыр…</div></div>`;
    if (!reportData) return `<div class="page-shell"><div class="empty-card"><h3>Есеп жүктелмеді</h3><p>Кабинетке қайта кіріп көріңіз.</p><button class="button primary" data-action="refresh-report">Қайта жүктеу</button></div></div>`;
    const { class: classroom, students, attempts, average, teacherName } = reportData;
    const filtered = students.filter((student) => student.nickname.toLocaleLowerCase("kk").includes(reportFilter.toLocaleLowerCase("kk")));
    const skillTotals = new Map();
    attempts.forEach((attempt) => (attempt.answers || []).forEach((answer) => {
      if (!skillTotals.has(answer.skill)) skillTotals.set(answer.skill, { correct: 0, total: 0 });
      const row = skillTotals.get(answer.skill); row.total += 1; if (answer.selected === answer.correct) row.correct += 1;
    }));
    const skillRows = [...skillTotals].sort((a, b) => a[1].correct / a[1].total - b[1].correct / b[1].total).slice(0, 5);
    return `<div class="page-shell"><section class="teacher-hero"><div><div class="eyebrow" style="color:#d4cef9">МҰҒАЛІМ КАБИНЕТІ</div><h1>Қош келдіңіз, ${esc(teacherName)}!</h1><p>${esc(classroom.name)} · дайындық барысы.</p></div><div class="class-code-box"><small>Оқушыларға айтылатын сынып атауы</small><strong>${esc(classroom.name)}</strong></div></section>
      <section class="teacher-stats"><article class="teacher-stat"><span>Оқушы саны</span><strong>${students.length}</strong></article><article class="teacher-stat"><span>Тапсырылған тест</span><strong>${attempts.length}</strong></article><article class="teacher-stat"><span>Сыныптың орташа нәтижесі</span><strong>${average === null ? "—" : `${average}%`}</strong></article><article class="teacher-stat"><span>Белгіленген үзіліс</span><strong>${attempts.reduce((sum, attempt) => sum + (attempt.focusLossCount || 0), 0) + students.reduce((sum, student) => sum + (student.openFocusLossCount || 0), 0)}</strong></article></section>
      <section class="report-panel"><div class="report-toolbar"><div><h3>Оқушылар және талпыныстар тарихы</h3><span class="tiny muted">${students.length ? "Нәтиже әр нұсқа бойынша сақталады" : "Оқушылар сынақ тапсырған соң нәтижелер осында шығады"}</span></div><div class="report-actions"><input class="search-input" id="report-search" type="search" value="${esc(reportFilter)}" placeholder="Оқушыны іздеу…" aria-label="Оқушыны атымен сүзу"><button class="button outline small" data-action="refresh-report">Жаңарту</button><button class="button outline small" data-action="export-csv">CSV жүктеу</button><button class="button soft small" data-action="print-report">PDF сақтау</button></div></div><div class="table-wrap"><table class="report-table"><thead><tr><th>Оқушы</th><th>Талпыныс</th><th>Орташа</th><th>Соңғы нұсқа</th><th>Соңғы нәтиже</th><th>Үзіліс белгісі</th></tr></thead><tbody>${filtered.length ? filtered.map((student) => {
        const tries = student.attempts || [];
        const avg = tries.length ? Math.round(tries.reduce((sum, attempt) => sum + attempt.percent, 0) / tries.length) : null;
        const latest = [...tries].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0];
        const pendingLosses = student.openFocusLossCount || 0;
        const focusSummary = `${latest?.focusLossCount || 0} рет${pendingLosses ? ` · аяқталмаған сынақта тағы ${pendingLosses}` : ""}`;
        return `<tr><td><strong>${esc(student.nickname)}</strong></td><td>${tries.length}</td><td>${avg === null ? "—" : `${avg}%`}</td><td>${esc(latest?.testTitle || "Әлі тапсырмады")}</td><td>${latest ? `<span class="score-chip">${latest.score}/${latest.total} · ${latest.percent}%</span>` : "—"}</td><td>${(latest?.focusLossCount || pendingLosses) ? `<span class="integrity-chip">${focusSummary}</span>` : `<span class="muted">Жоқ</span>`}</td></tr>`;
      }).join("") : `<tr><td colspan="6" class="table-empty">Сүзгіге сәйкес оқушы табылмады.</td></tr>`}</tbody></table></div></section>
      <div class="section-heading"><div><h2>Дағды картасы</h2><p>Сынып жауаптарының қай бағытта жиі қиналғанын көрсетеді.</p></div></div>
      ${skillRows.length ? `<section class="side-card skill-list">${skillRows.map(([skill, row]) => { const percent = Math.round(row.correct / row.total * 100); return `<div><div class="skill-row"><strong>${esc(skill)}</strong><span>${row.correct}/${row.total} · ${percent}%</span></div><div class="skill-bar"><span data-width="${percent}"></span></div></div>`; }).join("")}</section>` : `<div class="empty-card"><div class="empty-icon">⌁</div><h3>Дағды картасы әлі бос</h3><p>Оқушылар сынақты аяқтаған кезде әр сұрақ дағды бойынша есепке алынады.</p></div>`}
      ${attempts.length ? `<div class="section-heading"><div><h2>Соңғы талпыныстар</h2><p>Жаңа нәтиже алдымен көрсетіледі.</p></div></div><section class="report-panel table-wrap"><table class="report-table"><thead><tr><th>Оқушы</th><th>Нұсқа</th><th>Нәтиже</th><th>Уақыт</th><th>Үзіліс белгісі</th><th>Күні</th></tr></thead><tbody>${attempts.slice(0, 20).map((attempt) => `<tr><td>${esc(attempt.nickname)}</td><td>${esc(attempt.testTitle)}</td><td><span class="score-chip">${attempt.score}/${attempt.total} · ${attempt.percent}%</span></td><td>${Math.floor(attempt.elapsedSeconds / 60)} мин</td><td>${attempt.focusLossCount ? `<span class="integrity-chip">${attempt.focusLossCount} рет</span>` : "Жоқ"}</td><td>${new Date(attempt.submittedAt).toLocaleDateString("kk-KZ")}</td></tr>`).join("")}</tbody></table></section>` : ""}
      <p class="privacy-note">Үзіліс белгісі браузердің бет көрінуі/фокусы өзгергенін көрсетеді және автоматты дәлел болып саналмайды: хабарлама, қоңырау не браузер әрекеті де белгі түсіруі мүмкін. Оқушы басқа құрылғыны пайдаланса немесе Gemini фокусты өзгертпей ашылса, сайт оны анықтай алмайды. ${window.BBJM_STATIC_MODE ? "GitHub Pages демо-нұсқасында дерек осы браузерде ғана сақталады." : apiBase ? "Бұл нұсқада жауаптар мен нәтижелер ортақ дерекқорда сақталып, мұғалім есебінде көрінеді." : "Жергілікті нұсқада дерек data/bbjm-data.json файлына сақталады."}</p>
    </div>`;
  }

  function renderTeacher() {
    if (user?.role !== "teacher") return teacherGate();
    return renderTeacherReport();
  }

  function render() {
    document.getElementById("account-area").innerHTML = accountHTML();
    if (view === "home") main.innerHTML = renderHome();
    else if (view === "practice") main.innerHTML = renderPractice();
    else if (view === "quiz") main.innerHTML = renderQuiz();
    else if (view === "result") main.innerHTML = renderResult();
    else if (view === "teacher") main.innerHTML = renderTeacher();
    document.querySelectorAll("[data-width]").forEach((bar) => { bar.setAttribute("aria-valuenow", bar.dataset.width); bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.style.width = `${bar.dataset.width}%`; });
    if (view === "teacher" && user?.role === "teacher" && !reportData && !reportLoading) loadReport();
    if (view === "quiz" && activeQuiz?.mode === "exam") runTimer();
    syncIntegrityCover();
  }

  async function loadReport() {
    reportLoading = true;
    render();
    try { reportData = await request("/api/teacher/report"); }
    catch (error) { reportData = null; notify(error.message); }
    reportLoading = false;
    if (view === "teacher") render();
  }

  function openModal(html) {
    modalContent.innerHTML = html;
    modal.classList.remove("hidden");
    modal.querySelector("input,button")?.focus();
  }

  function closeModal() { modal.classList.add("hidden"); modalContent.innerHTML = ""; }

  function showChooser() {
    openModal(`<h2 id="modal-title">Қай кабинетке кіресіз?</h2><p>Рөліңізді таңдаңыз. Оқушыға аты-жөні мен сыныбы жеткілікті, мұғалім бір кіру кодын қолданады.</p><div class="info-list"><button class="button primary full" data-action="choose-role" data-role="teacher">Мұғалім кабинеті</button><button class="button outline full" data-action="choose-role" data-role="student">Оқушы кабинеті</button></div>`);
  }

  function showStudentModal() {
    openModal(`<h2 id="modal-title">Оқушы болып кіру</h2><p>Сыныбыңыз бен аты-жөніңізді таңдаңыз. Оқушы кілті қажет емес.</p>${window.BBJM_STATIC_MODE ? `<div class="notice static-mode-note"><strong>GitHub Pages режимі:</strong> деректер әр браузерде бөлек сақталады. Мұғалім сынып ашқан браузерде ғана оқушы сол сыныпқа кіріп, нәтижесін ортақ көре алады.</div>` : ""}<form data-form="student-join"><div class="field-wrap"><label for="student-class-name">Сынып атауы</label>${classSelect("student-class-name", "className")}</div><div class="field-wrap" id="student-name-control"><label for="student-name">Оқушының аты-жөні</label>${studentNameControl()}</div>${apiBase ? `<p class="tiny muted">Тест жауаптары мен нәтижесі мұғалімнің ортақ есебінде сақталады.</p>` : ""}<div class="form-error" id="student-error"></div><button class="button primary full" type="submit">Жалғастыру</button></form>`);
  }

  function showKeyModal({ title, detail, keyLabel, key, role }) {
    openModal(`<h2 id="modal-title">${esc(title)}</h2><p>${esc(detail)}</p><div class="key-reveal"><small>${esc(keyLabel)}</small><strong>${esc(key)}</strong></div><p class="key-warning">Бұл кодты тек мұғалім сақтасын. Оқушыларға сынып атауын ғана айтыңыз.</p><button class="button primary full" data-action="continue-after-key" data-role="${esc(role)}">Түсіндім, жалғастыру</button>`);
  }

  function setIdentity(data, role) {
    localStorage.setItem("bbjm-auth-token", data.token);
    user = role === "teacher"
      ? { role, class: data.class, teacherName: data.teacherName || data.class?.name }
      : { role, class: data.class, student: data.student, attempts: data.attempts || [] };
    reportData = null;
  }

  async function handleForm(form) {
    const data = Object.fromEntries(new FormData(form).entries());
    const errorBox = form.querySelector(".form-error");
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    if (errorBox) errorBox.textContent = "";
    try {
      if (form.dataset.form === "teacher-create") {
        const result = await request("/api/classes", { method: "POST", body: JSON.stringify(data) });
        setIdentity({ ...result, teacherName: data.teacherName }, "teacher");
        showKeyModal({ title: "Сынып дайын!", detail: "Оқушыларға сынып атауын айтыңыз. Мұғалім кодын өзіңіз сақтаңыз.", keyLabel: "МҰҒАЛІМНІҢ КІРУ КОДЫ", key: result.teacherKey, role: "teacher" });
      } else if (form.dataset.form === "teacher-login") {
        const result = await request("/api/login", { method: "POST", body: JSON.stringify({ role: "teacher", ...data }) });
        setIdentity(result, "teacher"); closeModal(); setView("teacher");
      } else if (form.dataset.form === "student-join") {
        const result = await request("/api/students/join", { method: "POST", body: JSON.stringify(data) });
        setIdentity(result, "student");
        const pending = pendingExamId; pendingExamId = null;
        closeModal();
        if (pending) { setView("practice"); startTest(pending, "exam"); } else setView("home");
      }
    } catch (error) {
      if (errorBox) errorBox.textContent = error.message;
      else notify(error.message);
      if (submit) submit.disabled = false;
    }
  }

  async function finishQuiz(auto = false) {
    if (!activeQuiz) return;
    clearInterval(quizTimer);
    const rows = activeQuiz.items.map((item, index) => ({
      questionId: item.id, prompt: item.q.prompt, options: item.q.options, correct: item.q.correct,
      selected: activeQuiz.answers[index], explanation: item.q.explanation, skill: item.q.skill
    }));
    const score = rows.filter((row) => row.selected === row.correct).length;
    const total = rows.length;
    const percent = Math.round(score / total * 100);
    const elapsedSeconds = activeQuiz.mode === "exam" ? Math.max(0, Math.min(1800, 1800 - Math.ceil(Math.max(0, activeQuiz.deadline - Date.now()) / 1000))) : Math.floor((Date.now() - activeQuiz.startedAt) / 1000);
    lastResult = { title: activeQuiz.title, testId: activeQuiz.testId, rows, score, total, percent, elapsedSeconds };
    if (activeQuiz.testId) {
      const answers = rows.map((row) => ({ questionId: row.questionId, selected: row.selected }));
      const focusLossCount = activeQuiz.integrity?.switches || 0;
      const localAttempt = { testId: activeQuiz.testId, testTitle: activeQuiz.title, score, total, percent, answers: rows, elapsedSeconds, focusLossCount, focusLosses: activeQuiz.integrity?.events || [], submittedAt: new Date().toISOString() };
      if (user?.role === "student") {
        try {
          const saved = await request("/api/attempts", { method: "POST", body: JSON.stringify({ testId: activeQuiz.testId, sessionId: activeQuiz.sessionId, answers, elapsedSeconds, focusLossCount, focusLosses: activeQuiz.integrity?.events || [] }) });
          user.attempts = [saved.attempt, ...(user.attempts || [])];
          reportData = null;
        } catch (error) { notify(`Нәтиже осы құрылғыда сақталды. ${error.message}`); saveGuestAttempt(localAttempt); }
      } else saveGuestAttempt(localAttempt);
    }
    activeQuiz = null;
    sessionStorage.removeItem("bbjm-active-quiz");
    lastResult.wasAutoFinished = auto;
    syncIntegrityCover();
    setView("result");
  }

  function saveGuestAttempt(attempt) {
    const current = guestAttempts();
    current.unshift(attempt);
    localStorage.setItem("bbjm-guest-attempts", JSON.stringify(current.slice(0, 50)));
  }

  function exportCsv() {
    if (!reportData) return;
    const rows = [["Оқушы", "Нұсқа", "Дұрыс жауап", "Барлығы", "Пайыз", "Уақыт (секунд)", "Беттен кету белгісі", "Күні"]];
    reportData.attempts.forEach((attempt) => rows.push([attempt.nickname, attempt.testTitle, attempt.score, attempt.total, attempt.percent, attempt.elapsedSeconds, attempt.focusLossCount || 0, attempt.submittedAt]));
    const csv = "\uFEFF" + rows.map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `${reportData.class.code}-nәтиже.csv`; link.click(); URL.revokeObjectURL(url);
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action], .nav-link");
    if (!target) return;
    if (target.classList.contains("nav-link")) {
      const next = target.dataset.view;
      if (next === "teacher" && user?.role !== "teacher") { setView("teacher"); return; }
      if (next === "teacher") { reportData = null; reportLoading = false; }
      setView(next); return;
    }
    const action = target.dataset.action;
    if (action === "go-practice") setView("practice");
    else if (action === "go-home") setView("home");
    else if (action === "choose-login") showChooser();
    else if (action === "choose-role") { if (target.dataset.role === "teacher") { closeModal(); teacherGateTab = "login"; setView("teacher"); } else showStudentModal("login"); }
    else if (action === "open-student") showStudentModal("join");
    else if (action === "student-tab") showStudentModal(target.dataset.tab);
    else if (action === "teacher-tab") { teacherGateTab = target.dataset.tab; render(); }
    else if (action === "continue-after-key") {
      const role = target.dataset.role;
      const pending = role === "student" ? pendingExamId : null;
      pendingExamId = null;
      closeModal();
      if (pending) { setView("practice"); startTest(pending, "exam"); }
      else setView(role === "teacher" ? "teacher" : "home");
    }
    else if (action === "logout") { localStorage.removeItem("bbjm-auth-token"); user = null; reportData = null; setView("home"); notify("Жүйеден шықтыңыз."); }
    else if (action === "start-test" || action === "repeat-test") startTest(target.dataset.test, target.dataset.mode || "exam");
    else if (action === "answer") {
      if (!activeQuiz) return;
      activeQuiz.answers[activeQuiz.index] = Number(target.dataset.index);
      persistQuizSession();
      render();
    } else if (action === "previous") {
      activeQuiz.index = Math.max(0, activeQuiz.index - 1); activeQuiz.passageIndex = activeQuiz.items[activeQuiz.index].passageIndex; persistQuizSession(); render();
    } else if (action === "next") {
      activeQuiz.index = Math.min(activeQuiz.items.length - 1, activeQuiz.index + 1); activeQuiz.passageIndex = activeQuiz.items[activeQuiz.index].passageIndex; persistQuizSession(); render();
    } else if (action === "jump") {
      activeQuiz.index = Math.min(activeQuiz.items.length - 1, Number(target.dataset.index)); activeQuiz.passageIndex = activeQuiz.items[activeQuiz.index].passageIndex; persistQuizSession(); render();
    } else if (action === "select-passage") { activeQuiz.passageIndex = Number(target.dataset.index); render(); }
    else if (action === "finish") {
      const unanswered = activeQuiz.answers.filter((answer) => answer === null).length;
      if (unanswered && !window.confirm(`${unanswered} сұрақ жауапсыз қалды. Нәтижені қазір есептейміз бе?`)) return;
      finishQuiz(false);
    } else if (action === "exit-quiz") {
      if (!window.confirm("Сынақ аяқталмады. Нұсқаларға шығасыз ба? Бұл талпыныстың жауаптары сақталмайды.")) return;
      clearInterval(quizTimer); activeQuiz = null; sessionStorage.removeItem("bbjm-active-quiz"); syncIntegrityCover(); setView("practice");
    } else if (action === "focus-skill") startFocus(target.dataset.skill);
    else if (action === "refresh-report") { reportData = null; reportLoading = false; render(); }
    else if (action === "export-csv") exportCsv();
    else if (action === "print-report") window.print();
    else if (action === "about") showAbout();
  });

  document.addEventListener("submit", (event) => {
    const form = event.target.closest("form[data-form]");
    if (!form) return;
    event.preventDefault();
    handleForm(form);
  });

  document.addEventListener("change", (event) => {
    if (event.target.id !== "student-class-name") return;
    const form = event.target.closest("form[data-form=student-join]");
    const container = form?.querySelector("#student-name-control");
    if (!container) return;
    const selectedName = form.elements.name?.value || "";
    container.innerHTML = `<label for="student-name">Оқушының аты-жөні</label>${studentNameControl(event.target.value, selectedName)}`;
  });

  document.addEventListener("input", (event) => {
    if (event.target.id === "report-search") {
      reportFilter = event.target.value;
      const position = event.target.selectionStart;
      render();
      const replacement = document.getElementById("report-search");
      replacement?.focus(); replacement?.setSelectionRange(position, position);
    }
  });

  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("integrity-resume").addEventListener("click", resumeAfterFocusLoss);
  modal.addEventListener("click", (event) => { if (event.target === modal) closeModal(); });
  document.getElementById("menu-toggle").addEventListener("click", () => {
    const nav = document.querySelector(".main-nav");
    nav.classList.toggle("open");
    document.getElementById("menu-toggle").setAttribute("aria-expanded", nav.classList.contains("open"));
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") recordFocusLoss("hidden");
    else if (view === "teacher" && user?.role === "teacher") {
      reportData = null;
      reportLoading = false;
      loadReport();
    }
  });
  setInterval(() => {
    if (view === "teacher" && user?.role === "teacher" && !reportLoading) {
      reportData = null;
      loadReport();
    }
  }, 30000);
  window.addEventListener("blur", () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (document.visibilityState !== "hidden" && !document.hasFocus()) recordFocusLoss("blur");
    }, 250);
  });
  window.addEventListener("pagehide", () => recordFocusLoss("pagehide"));

  const blockExamCopy = (event) => {
    if (activeQuiz?.mode === "exam" && event.target.closest?.(".quiz-layout")) event.preventDefault();
  };
  ["contextmenu", "copy", "cut", "paste"].forEach((eventName) => document.addEventListener(eventName, blockExamCopy));
  document.addEventListener("keydown", (event) => {
    const shortcut = (event.ctrlKey || event.metaKey) && ["a", "c", "p", "s", "x"].includes(event.key.toLowerCase());
    if (activeQuiz?.mode === "exam" && shortcut && event.target.closest?.(".quiz-layout")) event.preventDefault();
  });

  function showAbout() {
    openModal(`<h2 id="modal-title">Тренажер форматы</h2><p>Бұл нұсқа қазақ тіліндегі оқу сауаттылығына арналған дайындық құралы.</p><div class="info-list"><div class="info-row"><span class="info-check">01</span><span>Әр толық нұсқада екі мәтінге құрылған 15 тапсырма бар.</span></div><div class="info-row"><span class="info-check">02</span><span>Әр тапсырмада төрт жауап нұсқасы, бір дұрыс жауап және түсіндірме бар.</span></div><div class="info-row"><span class="info-check">03</span><span>Толық сынаққа 30 минут беріледі. Үйрену режимінде жауаптан кейін түсіндірме ашылады.</span></div><div class="info-row"><span class="info-check">04</span><span>Ресми ББЖМ нәтижелері 500 балдық шкалаға келтірілуі мүмкін; мұнда көрсетілген пайыз — жаттығу нәтижесі ғана.</span></div></div><button class="button primary full" data-action="go-practice">Тренажерді ашу</button>`);
  }

  async function boot() {
    try {
      await request("/api/status");
      if (authToken()) {
        try { user = await request("/api/me"); }
        catch { localStorage.removeItem("bbjm-auth-token"); user = null; }
      }
      const restored = restoreQuiz();
      if (restored) {
        activeQuiz = restored;
        view = "quiz";
        render();
        if (restored.expired) finishQuiz(true); else if (restored.mode === "exam") runTimer();
      } else render();
    } catch (error) {
      main.innerHTML = `<div class="page-shell"><div class="empty-card"><h3>Қызметке қосылу мүмкін болмады</h3><p>Интернет байланысын тексеріп, бетті қайта ашыңыз. Нәтиже сақталмай тұрып көрсетілмейді.</p><div class="form-error">${esc(error.message)}</div></div></div>`;
    }
  }

  boot();
})();
