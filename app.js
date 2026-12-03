/* DataGym interface. All dynamic text goes through esc() / md() before reaching innerHTML. */
(function () {
  "use strict";
  const CFG = window.DG_CONFIG, DG = window.DG, STR = window.DG_STRINGS;
  const DEMO = !CFG.API_URL;
  const root = document.getElementById("app");
  const DONT_KNOW = "(don't know)";

  /* ---------- storage ---------- */
  const mem = {};
  const store = {
    get(k, d) { try { const v = localStorage.getItem("dg_" + k); return v === null ? (k in mem ? mem[k] : d) : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
    set(k, v) { mem[k] = v; try { localStorage.setItem("dg_" + k, JSON.stringify(v)); } catch (e) { /* private window */ } },
    del(k) { delete mem[k]; try { localStorage.removeItem("dg_" + k); } catch (e) { /* ignore */ } },
  };

  const params = new URLSearchParams(location.search);
  if (params.get("c")) store.set("code", params.get("c"));

  const S = {
    lang: store.get("lang", "en"), user: store.get("user", null), events: [], pending: [],
    view: "today", topic: null, session: null, login: {}, coach: null, sync: "saved", teacher: {}, query: "",
  };
  let IX = null;

  /* ---------- text ---------- */
  const t = (k, v) => {
    let s = (STR[S.lang] && STR[S.lang][k]) || STR.en[k] || k;
    if (v) Object.keys(v).forEach((n) => { s = s.split("{" + n + "}").join(v[n]); });
    return s;
  };
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // one left-to-right run: English words together with the commas, spaces and signs between them
  const LATIN = /[A-Za-z][A-Za-z0-9_.,'+\-\/ =<>*%:]*[A-Za-z0-9_'%]|[A-Za-z]/g;
  function plain(s) {
    if (S.lang !== "he") return esc(s);
    let out = "", at = 0, m;
    LATIN.lastIndex = 0;
    while ((m = LATIN.exec(s))) {
      out += esc(s.slice(at, m.index)) + '<bdi dir="ltr"' + (m[0].length <= 24 ? ' class="nb"' : "") + ">" + esc(m[0]) + "</bdi>";
      at = m.index + m[0].length;
    }
    return out + esc(s.slice(at));
  }
  // prose with `inline code`
  const md = (s) => String(s === undefined ? "" : s).split("`").map((p, i) => (i % 2 ? '<code dir="ltr"' + (p.length <= 30 ? ' class="nb"' : "") + ">" + esc(p) + "</code>" : plain(p))).join("");
  const L = (o) => (o && typeof o === "object" ? o[S.lang] || o.en : o);
  const lineEn = (x) => (typeof x === "string" ? x.trim() : x.en); // how an ordering line is logged
  const isProse = (it) => typeof it.lines[0] === "object";
  const tr = (k, v) => plain(t(k, v));
  const topicName = (id) => (IX.topics[id] ? L(IX.topics[id]) : id);
  const modName = (id) => { const m = IX.data.modules.find((x) => x.id === id); return m ? L(m) : id; };

  /* ---------- code and tables ---------- */
  const KW = {
    sql: "SELECT FROM WHERE GROUP BY ORDER HAVING JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AS AND OR NOT IN IS NULL LIKE ILIKE BETWEEN DISTINCT LIMIT OFFSET CASE WHEN THEN ELSE END WITH UNION ALL INTERSECT EXCEPT INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW ALTER DROP ADD COLUMN PRIMARY KEY FOREIGN REFERENCES UNIQUE CHECK DEFAULT OVER PARTITION ASC DESC EXISTS FUNCTION PROCEDURE RETURNS LANGUAGE CALL REPLACE COUNT SUM AVG MIN MAX ROUND ROW_NUMBER RANK DENSE_RANK LAG LEAD NTILE COALESCE CAST EXTRACT INT INTEGER TEXT NUMERIC DATE VARCHAR SERIAL BOOLEAN TRUE FALSE NULLS FIRST LAST",
    py: "False None True and as break continue def elif else for from if import in is not or pass return while with print len range int float str bool list dict set tuple type sum min max sorted round open input abs",
  };
  const KWSET = { sql: new Set(KW.sql.split(" ")), py: new Set(KW.py.split(" ")) };
  function highlight(code, mod) {
    const lang = mod === "sql" ? "sql" : "py";
    const re = lang === "sql"
      ? /(--[^\n]*)|('(?:[^']|'')*')|("[^"]*")|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]+\b)/g
      : /(#[^\n]*)|('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|(\u0000)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]+\b)/g;
    let out = "", at = 0, m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(at, m.index));
      let cls = "";
      if (m[1]) cls = "c"; else if (m[2]) cls = "s"; else if (m[4]) cls = "n"; else if (m[5] && KWSET[lang].has(m[5])) cls = "k";
      out += cls ? '<span class="' + cls + '">' + esc(m[0]) + "</span>" : esc(m[0]);
      at = m.index + m[0].length;
    }
    return out + esc(code.slice(at));
  }
  const codeBlock = (code, mod) => '<pre class="code" dir="ltr"><code>' + highlight(code, mod) + "</code></pre>";
  function tableHtml(name, cols, rows) {
    const cell = (v) => (v === null || v === undefined ? '<td class="null">NULL</td>' : "<td>" + esc(v) + "</td>");
    return '<figure class="tbl" dir="ltr">' + (name ? "<figcaption>" + esc(name) + "</figcaption>" : "") +
      '<div class="scroll"><table><thead><tr>' + cols.map((c) => "<th>" + esc(c) + "</th>").join("") + "</tr></thead><tbody>" +
      rows.map((r) => "<tr>" + r.map(cell).join("") + "</tr>").join("") + "</tbody></table></div></figure>";
  }
  const tablesHtml = (names) => (names || []).map((n) => (IX.data.tables[n] ? tableHtml(n, IX.data.tables[n].cols, IX.data.tables[n].rows) : "")).join("");
  const filesHtml = (names) => (names || []).map((n) => '<figure class="tbl" dir="ltr"><figcaption>' + esc(n) + '</figcaption><pre class="file">' + esc(IX.data.files[n] || "") + "</pre></figure>").join("");

  /* ---------- backend ---------- */
  function demoApi(action, p) {
    const db = store.get("demo_db", { pin: "", events: [] });
    const students = [{ sid: "demo", name: "Test Student", hasPin: !!db.pin }];
    if (action === "roster") return { ok: true, students };
    if (action === "login") {
      if (db.pin && db.pin !== p.pin) return { ok: false, error: "pin" };
      db.pin = p.pin; store.set("demo_db", db);
      return { ok: true, token: "demo", name: "Test Student", events: db.events };
    }
    if (action === "sync") {
      const have = new Set(db.events.map((e) => e.id));
      (p.events || []).forEach((e) => { if (!have.has(e.id)) db.events.push(e); });
      store.set("demo_db", db);
      return { ok: true, saved: (p.events || []).map((e) => e.id), events: p.pull ? db.events : undefined };
    }
    if (action === "teacher") {
      if (p.pin !== "000000") return { ok: false, error: "pin" };
      return { ok: true, students, events: db.events.map((e) => Object.assign({ sid: "demo" }, e)) };
    }
    return { ok: false, error: "bad_request" };
  }
  async function api(action, payload) {
    if (DEMO) return demoApi(action, payload || {});
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch(CFG.API_URL, { method: "POST", body: JSON.stringify(Object.assign({ action }, payload)), signal: ctl.signal });
      return await r.json();
    } catch (e) {
      return { ok: false, error: "network" };
    } finally { clearTimeout(timer); }
  }
  const errText = (e) => t({ code: "badCode", pin: "badPin", locked: "locked", network: "offline", no_teacher_pin: "tNoPin" }[e] || "serverError");

  /* ---------- events and sync ---------- */
  const saveLocal = () => { if (S.user) { store.set("ev_" + S.user.sid, S.events); store.set("pend_" + S.user.sid, S.pending); } };
  function loadLocal() { S.events = store.get("ev_" + S.user.sid, []); S.pending = store.get("pend_" + S.user.sid, []); }
  function merge(server) {
    const map = new Map(S.events.map((e) => [e.id, e]));
    (server || []).forEach((e) => map.set(e.id, e));
    S.events = Array.from(map.values()).sort((a, b) => a.t - b.t);
  }
  const newId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  function log(m, item, ok, answer, seconds, marker) {
    const now = Date.now();
    const e = { id: newId(), t: now, d: DG.dayKey(now), m, q: item ? item.id : marker, top: item ? item.topic : "", mod: item ? item.module : "", ok: ok ? 1 : 0, a: String(answer || "").slice(0, 300), s: Math.round(seconds || 0) };
    S.events.push(e); S.pending.push(e.id); saveLocal(); queueSync();
    return e;
  }
  let syncTimer = null, syncing = false;
  function queueSync(delay) { clearTimeout(syncTimer); syncTimer = setTimeout(() => sync(false), delay === undefined ? 1500 : delay); }
  function setSync(v) { S.sync = v; const el = document.getElementById("sync"); if (el) el.textContent = t(DEMO ? "demo" : v); }
  async function sync(pull) {
    if (!S.user) return;
    if (syncing) return queueSync();
    const user = S.user;
    const ids = new Set(S.pending);
    const batch = S.events.filter((e) => ids.has(e.id)).slice(0, 200);
    if (!batch.length && !pull) return setSync("saved");
    syncing = true; setSync("saving");
    const r = await api("sync", { sid: user.sid, token: user.token, events: batch, pull });
    syncing = false;
    if (S.user !== user) return;
    if (!r.ok) {
      if (r.error === "auth") { signOut(); return; }
      setSync("waiting"); return queueSync(20000);
    }
    const saved = new Set(r.saved || []);
    S.pending = S.pending.filter((id) => !saved.has(id));
    if (r.events) merge(r.events);
    saveLocal(); setSync("saved");
    if (S.pending.length) queueSync(500);
    else if (pull && !S.session) render();
  }
  window.addEventListener("online", () => queueSync(0));
  document.addEventListener("visibilitychange", () => { if (S.user) queueSync(0); });

  /* ---------- login ---------- */
  async function loadRoster() {
    S.login = { loading: true }; render();
    const code = store.get("code", "");
    if (!DEMO && !code) { S.login = { needCode: true }; return render(); }
    const r = await api("roster", { code });
    if (r.ok) S.login = { students: r.students };
    else if (r.error === "code") { store.del("code"); S.login = { needCode: true, error: "code" }; }
    else S.login = { failed: r.error };
    render();
  }
  async function submitPin() {
    const lg = S.login, p1 = (document.getElementById("pin1") || {}).value || "", p2 = document.getElementById("pin2");
    if (!/^\d{4}$/.test(p1)) { lg.error = "enterPin"; return render(); }
    if (p2 && p2.value !== p1) { lg.error = "pinMismatch"; return render(); }
    lg.busy = true; lg.error = null; render();
    const r = await api("login", { code: store.get("code", ""), sid: lg.pick.sid, pin: p1 });
    lg.busy = false;
    if (!r.ok) { lg.error = r.error; return render(); }
    S.user = { sid: lg.pick.sid, name: r.name, token: r.token };
    store.set("user", S.user);
    loadLocal(); merge(r.events);
    const onServer = new Set((r.events || []).map((e) => e.id));
    S.pending = S.events.filter((e) => !onServer.has(e.id)).map((e) => e.id);
    saveLocal(); S.view = "today"; render(); queueSync(0);
  }
  function signOut() {
    store.del("user"); S.user = null; S.events = []; S.pending = []; S.session = null; S.coach = null; S.view = "today";
    loadRoster();
  }

  function loginView() {
    const lg = S.login;
    let body = "";
    if (lg.loading) body = '<p class="muted">' + tr("loading") + "</p>";
    else if (lg.failed) body = '<p class="error">' + plain(errText(lg.failed)) + '</p><button class="btn" data-act="reload">' + tr("retry") + "</button>";
    else if (lg.needCode) body = "<h2>" + tr("needCode") + '</h2><p class="muted">' + tr("codeHint") + '</p><form data-form="code"><input id="code" class="field" dir="ltr" autocapitalize="off" autocomplete="off" spellcheck="false"><button class="btn">' + tr("continue") + "</button></form>" + (lg.error ? '<p class="error">' + tr("badCode") + "</p>" : "");
    else if (lg.pick) {
      const fresh = !lg.pick.hasPin;
      const pin = (id) => '<input id="' + id + '" class="field pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" dir="ltr">';
      const known = ["pinMismatch", "enterPin"];
      body = '<h2 dir="auto">' + esc(lg.pick.name) + "</h2><form data-form=\"pin\"><label>" + tr(fresh ? "newPin" : "enterPin") + "</label>" + pin("pin1") +
        (fresh ? "<label>" + tr("confirmPin") + "</label>" + pin("pin2") + '<p class="muted">' + tr("newPinHint") + "</p>" : "") +
        (lg.error ? '<p class="error">' + plain(known.includes(lg.error) ? t(lg.error) : errText(lg.error)) + "</p>" : "") +
        '<button class="btn"' + (lg.busy ? " disabled" : "") + ">" + tr(lg.busy ? "loading" : "signIn") + '</button></form><button class="link" data-act="unpick">' + tr("notYou") + "</button>";
    } else if (lg.students) {
      body = "<h2>" + tr("pickName") + "</h2>" + (lg.students.length ? '<div class="names">' + lg.students.map((s, i) => '<button class="name" data-act="pick" data-i="' + i + '" dir="auto">' + esc(s.name) + "</button>").join("") + "</div>" : '<p class="muted">' + tr("noStudents") + "</p>");
    }
    return '<main class="login"><div class="hero"><img src="icon.svg" alt="" width="64" height="64"><h1 dir="ltr">DataGym</h1><p>' + tr("tagline") + '</p></div><div class="card">' + body + '</div><button class="link" data-act="teacher">' + tr("teacher") + "</button></main>";
  }

  /* ---------- sessions ---------- */
  function startSession(mode, items) {
    if (mode !== "diag" && !items.length) return;
    S.coach = null;
    S.session = { mode, items, i: 0, results: [], state: null };
    S.view = "session";
    nextQuestion();
  }
  function nextQuestion() {
    const s = S.session;
    let item, info = null;
    if (s.mode === "diag") {
      info = DG.diagNext(IX, S.events, S.user.sid);
      if (!info) { if (!DG.diagDone(S.events)) log("meta", null, 1, "", 0, "diag_done"); s.finished = true; return render(); }
      item = info.item;
    } else {
      item = s.items[s.i];
      if (!item) {
        if (s.mode === "weekly") log("meta", null, 1, "", 0, "weekly_done");
        s.finished = true; return render();
      }
    }
    const order = item.type === "mc" ? DG.shuffle(item.options.map((_, k) => k)) : null;
    let lines = null;
    if (item.type === "order") {
      lines = DG.shuffle(item.lines.map((_, k) => k));
      if (lines.every((v, k) => v === k)) lines.push(lines.shift());
    }
    s.state = { item, info, order, lines, picked: [], choice: null, typed: "", checked: false, ok: false, start: Date.now() };
    render(); window.scrollTo(0, 0);
  }
  function answer(dontKnow) {
    const s = S.session, q = s.state, it = q.item;
    if (q.checked) return;
    let ok = false, text = DONT_KNOW;
    if (!dontKnow) {
      if (it.type === "mc") {
        if (q.choice === null) return;
        ok = q.choice === 0; const o = it.options[q.choice]; text = typeof o === "object" ? o.en : o;
      } else if (it.type === "fill") {
        if (!q.typed.trim()) return;
        ok = DG.checkTyped(it, q.typed); text = q.typed;
      } else {
        if (q.picked.length !== it.lines.length) return;
        ok = q.picked.every((v, k) => it.lines[v] === it.lines[k]); text = q.picked.map((v) => lineEn(it.lines[v])).join(" / ");
      }
    }
    q.checked = true; q.ok = ok;
    log(s.mode, it, ok, text, Math.min(600, (Date.now() - q.start) / 1000));
    s.results.push({ item: it, ok });
    if (s.mode === "diag") { s.i++; return nextQuestion(); }
    render();
    const fb = document.getElementById("feedback"); if (fb) fb.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function questionView() {
    const s = S.session;
    if (s.finished) return summaryView();
    const q = s.state, it = q.item, diag = s.mode === "diag";
    let head, pct;
    if (diag) {
      head = t("diagPart", { a: q.info.moduleIndex + 1, b: q.info.moduleCount, m: modName(q.info.module) });
      pct = Math.min(96, Math.round((q.info.number / 40) * 100));
    } else {
      head = topicName(it.topic) + " · " + (s.i + 1) + "/" + s.items.length;
      pct = Math.round((s.i / s.items.length) * 100);
    }
    let body = '<div class="qtext">' + md(L(it.q)) + "</div>" + tablesHtml(it.tables) + filesHtml(it.files);
    if (it.code && it.type !== "fill") body += codeBlock(it.code, it.module);
    if (it.type === "mc") {
      body += '<div class="opts">' + q.order.map((k) => {
        const o = it.options[k];
        let cls = "opt";
        if (q.checked) { if (k === 0) cls += " good"; else if (k === q.choice) cls += " bad"; }
        else if (k === q.choice) cls += " on";
        const inner = typeof o === "object" ? "<span>" + md(L(o)) + "</span>" : '<span class="mono" dir="ltr">' + esc(o) + "</span>";
        return '<button class="' + cls + '" data-act="choose" data-k="' + k + '" aria-pressed="' + (k === q.choice) + '"' + (q.checked ? " disabled" : "") + ">" + inner + "</button>";
      }).join("") + "</div>";
    } else if (it.type === "fill") {
      body += codeBlock(it.code, it.module) + '<form data-form="fill"><label for="typed">' + tr("typeAnswer") + '</label><input id="typed" class="field mono" dir="ltr" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" value="' + esc(q.typed) + '"' + (q.checked ? " readonly" : "") + "></form>";
    } else {
      const rest = q.lines.filter((k) => !q.picked.includes(k));
      const line = (k, act) => '<button class="line' + (isProse(it) ? " prose" : "") + '" data-act="' + act + '" data-k="' + k + '" dir="' + (isProse(it) ? "auto" : "ltr") + '"' + (q.checked ? " disabled" : "") + ">" + (isProse(it) ? md(L(it.lines[k])) : highlight(it.lines[k], it.module)) + "</button>";
      body += '<p class="muted">' + tr("tapLines") + '</p><div class="chosen" aria-label="' + esc(t("yourOrder")) + '">' + q.picked.map((k) => line(k, "unline")).join("") + '</div><div class="pool">' + rest.map((k) => line(k, "line")).join("") + "</div>";
    }
    const ready = it.type === "mc" ? q.choice !== null : it.type === "fill" ? !!q.typed.trim() : q.picked.length === it.lines.length;
    let actions = "";
    if (!q.checked) {
      actions = '<button class="btn" id="checkBtn" data-act="check"' + (ready ? "" : " disabled") + ">" + tr(diag ? "next" : "check") + "</button>" + (diag ? '<button class="btn ghost" data-act="idk">' + tr("idk") + "</button>" : "");
    } else {
      const right = it.type === "fill" ? codeBlock(it.accept[0], it.module) : it.type === "order" ? (isProse(it) ? '<ol class="steps">' + it.lines.map((x) => "<li>" + md(L(x)) + "</li>").join("") + "</ol>" : codeBlock(it.lines.join("\n"), it.module)) : "";
      actions = '<div id="feedback" class="feedback ' + (q.ok ? "good" : "bad") + '" role="status"><strong>' + tr(q.ok ? "correct" : "wrong") + "</strong>" +
        (!q.ok && right ? "<p>" + tr("answerIs") + ":</p>" + right : "") + "<p>" + md(L(it.why)) + "</p></div>" +
        '<button class="btn" data-act="next">' + tr(s.i + 1 >= s.items.length ? "finish" : "next") + "</button>" +
        (q.flagged ? '<p class="muted">' + tr("flagged") + "</p>" : '<button class="link" data-act="flag">⚑ ' + tr("flag") + "</button>");
    }
    return '<header class="qbar"><button class="link" data-act="home">✕ ' + tr("quit") + "</button><span>" + plain(head) + '</span></header><div class="progress"><i style="width:' + pct + '%"></i></div><main class="q">' + body + '<div class="actions">' + actions + "</div></main>";
  }

  function bar(label, value, cls) {
    return '<div class="barrow ' + (cls || "") + '"><span class="barlabel">' + label + '</span><span class="track"><i style="width:' + value + '%"></i></span><span class="num" dir="ltr">' + value + "%</span></div>";
  }

  function summaryView() {
    const s = S.session;
    if (s.mode === "diag") {
      const stats = DG.topicStats(IX, S.events), scores = DG.moduleScores(IX, stats);
      const g = DG.groups(IX, stats, DG.dayKey());
      const first = g.weak.concat(g.fresh).slice(0, 3);
      return '<main><div class="card"><h2>' + tr("diagDoneTitle") + '</h2><p class="muted">' + tr("diagDoneText") + "</p>" +
        IX.data.modules.map((m) => bar(plain(L(m)), scores[m.id])).join("") + "<h3>" + tr("focusFirst") + '</h3><ul class="plain">' +
        first.map((id) => "<li>" + plain(modName(IX.topics[id].module)) + " · " + plain(topicName(id)) + "</li>").join("") + '</ul><button class="btn" data-act="home">' + tr("home") + "</button></div></main>";
    }
    const right = s.results.filter((r) => r.ok).length;
    const wrong = s.results.filter((r) => !r.ok).map((r) => r.item);
    return '<main><div class="card center"><h2>' + tr("resultTitle") + '</h2><p class="big" dir="ltr">' + right + "/" + s.results.length + "</p><p>" + tr("resultScore", { a: right, b: s.results.length }) + "</p>" +
      (wrong.length ? '<button class="btn ghost" data-act="retry">' + tr("again") + "</button>" : "") + '<button class="btn" data-act="home">' + tr("home") + "</button></div></main>";
  }

  /* ---------- main screens ---------- */
  function todayView() {
    const today = DG.dayKey(), act = DG.activity(S.events, today);
    let h = '<div class="greet"><h2>' + tr("hi", { name: S.user.name.split(" ")[0] }) + '</h2><span class="chip">🔥 ' + (act.streak ? tr("streak", { n: act.streak }) : tr("streakZero")) + "</span></div>";
    if (!DG.diagDone(S.events)) {
      const n = DG.answers(S.events).filter((e) => e.m === "diag").length;
      return h + '<div class="card hot"><h3>' + tr("diagTitle") + "</h3><p>" + tr("diagText") + '</p><button class="btn" data-act="diag">' + (n ? tr("diagResume", { n }) : tr("diagStart")) + "</button></div>";
    }
    const wk = DG.weeklyStatus(S.events, today);
    if (wk.due) h += '<div class="card warn"><h3>' + tr("weeklyTitle") + "</h3><p>" + tr("weeklyText") + '</p><button class="btn" data-act="weekly">' + tr(wk.inProgress ? "weeklyResume" : "weeklyStart") + "</button></div>";
    const plan = DG.dailyPlan(IX, S.events, S.user.sid, today);
    const total = plan.items.length, done = plan.done;
    h += '<div class="card hot"><h3>' + tr("dailyTitle") + '</h3><p class="muted">' + tr("dailyMeta", { n: total }) + "</p>" +
      (plan.focus ? "<p><strong>" + tr("focus") + ":</strong> " + plain(modName(IX.topics[plan.focus].module)) + " · " + plain(topicName(plan.focus)) + "</p>" : "") +
      '<div class="progress big"><i style="width:' + (total ? (done / total) * 100 : 0) + '%"></i></div>';
    if (plan.left.length) h += '<button class="btn" data-act="daily">' + (done ? tr("dailyResume", { a: done, b: total }) : tr("dailyStart")) + "</button>" + (plan.focus ? '<button class="btn ghost" data-act="topic" data-id="' + plan.focus + '">' + tr("readCard") + "</button>" : "");
    else h += "<p>✅ " + tr("dailyDone") + '</p><button class="btn" data-act="extra">' + tr("keepGoing") + "</button>";
    h += "</div>";
    const open = DG.openMistakes(IX, S.events);
    if (open.length) h += '<button class="btn ghost wide" data-act="review">' + tr("fixMistakes", { n: open.length }) + "</button>";
    const fIds = DG.focusTopics(IX);
    if (fIds.length) {
      const stats = DG.topicStats(IX, S.events);
      h += '<section class="card"><h3>' + tr("focusTitle") + '</h3><p class="muted">' + tr("focusHint") + "</p>" +
        fIds.map((id) => topicRow(IX.topics[id], stats)).join("") + "</section>";
    }
    return h;
  }

  const statusChip = (s) => '<span class="status ' + s + '">' + tr("s_" + s) + "</span>";
  function topicRow(t_, stats) {
    const st = stats[t_.id];
    return '<button class="trow" data-act="topic" data-id="' + t_.id + '"><span class="tname">' + plain(L(t_)) + "</span>" + statusChip(st.status) + '<span class="track"><i class="' + st.status + '" style="width:' + (st.mastery || 0) + '%"></i></span></button>';
  }
  function matches(tp, q) {
    const c = IX.data.cards[tp.id] || {};
    return JSON.stringify([tp.en, tp.he, c.rule, c.trap, c.more, c.example]).toLowerCase().includes(q.toLowerCase());
  }
  function learnList() {
    const stats = DG.topicStats(IX, S.events), q = S.query.trim();
    const html = IX.data.modules.map((m) => {
      const list = IX.data.topics.filter((x) => x.module === m.id && (!q || matches(x, q)));
      return list.length ? '<section class="card"><h3>' + plain(L(m)) + "</h3>" + list.map((x) => topicRow(x, stats)).join("") + "</section>" : "";
    }).join("");
    return html || '<p class="muted">' + tr("noResults") + "</p>";
  }
  const learnView = () => "<h2>" + tr("learnTitle") + '</h2><input class="field" id="search" type="search" dir="auto" placeholder="' + esc(t("search")) + '" value="' + esc(S.query) + '"><div id="list">' + learnList() + "</div>";

  function topicView() {
    const id = S.topic, tp = IX.topics[id], c = IX.data.cards[id], stats = DG.topicStats(IX, S.events);
    let h = '<button class="link" data-act="learn">‹ ' + tr("back") + '</button><p class="eyebrow">' + plain(modName(tp.module)) + "</p><h2>" + plain(L(tp)) + "</h2>" + statusChip(stats[id].status);
    if (c) {
      const ex = c.example || {};
      h += '<div class="card"><p>' + md(L(c.rule)) + "</p></div>" +
        '<div class="card"><h3>' + tr("example") + "</h3><p>" + md(L(ex.text)) + "</p>" + tablesHtml(ex.tables) + filesHtml(ex.files) + (ex.code ? codeBlock(ex.code, tp.module) : "") +
        (ex.output ? '<p class="muted">' + tr("result") + "</p>" + (typeof ex.output === "string" ? '<pre class="out" dir="ltr">' + esc(ex.output) + "</pre>" : tableHtml("", ex.output.cols, ex.output.rows.map((r) => r.map((v) => (v === "NULL" ? null : v))))) : "") + "</div>" +
        '<div class="card warn"><h3>' + tr("trap") + "</h3><p>" + md(L(c.trap)) + "</p></div>" +
        '<details class="card"><summary>' + tr("more") + "</summary><p>" + md(L(c.more)) + "</p></details>";
    }
    return h + '<button class="btn wide" data-act="practise" data-id="' + id + '">' + tr("practiceTopic") + "</button>";
  }

  const answerText = (it) => (it.type === "fill" ? it.accept[0] : it.type === "order" ? it.lines.map((x) => (typeof x === "string" ? x.trim() : L(x))).join(" / ") : typeof it.options[0] === "object" ? L(it.options[0]) : it.options[0]);
  function givenText(it, a) {
    if (a === DONT_KNOW) return t("dontKnow");
    if (it && it.type === "mc") { const o = it.options.find((x) => typeof x === "object" && x.en === a); if (o) return L(o); }
    if (it && it.type === "order" && isProse(it)) return a.split(" / ").map((p) => L(it.lines.find((x) => x.en === p) || p)).join(" / ");
    return a;
  }
  function mistakeCard(it, e, forTeacher) {
    return '<li class="mistake"><div class="muted">' + plain(topicName(it.topic)) + (e ? ' · <span class="date" dir="ltr">' + esc(e.d) + "</span>" : "") + "</div><div>" + md(L(it.q)) + "</div>" +
      (it.code ? codeBlock(it.code, it.module) : "") +
      (e ? '<div class="given">' + tr(forTeacher ? "tGiven" : "youSaid") + ': <span dir="auto">' + esc(givenText(it, e.a)) + "</span></div>" : "") +
      '<div class="right">' + tr(forTeacher ? "tCorrect" : "answerIs") + ': <span dir="auto">' + esc(answerText(it)) + "</span></div>" +
      (forTeacher ? "" : "<div class=\"muted\">" + md(L(it.why)) + "</div>") + "</li>";
  }

  function progressView() {
    const today = DG.dayKey(), act = DG.activity(S.events, today), stats = DG.topicStats(IX, S.events);
    const tile = (v, k) => '<div class="tile"><b dir="ltr">' + v + "</b><span>" + tr(k) + "</span></div>";
    let h = "<h2>" + tr("progressTitle") + '</h2><div class="tiles">' + tile(act.answered, "answered") + tile(act.accuracy + "%", "accuracy") + tile(act.days, "days") + tile(act.minutes, "minutes") + "</div>";
    if (DG.diagDone(S.events)) {
      const first = DG.moduleScores(IX, DG.topicStats(IX, S.events.filter((e) => e.m === "diag"))), cur = DG.moduleScores(IX, stats);
      h += '<div class="card"><h3>' + tr("compare") + '</h3><p class="muted">' + tr("compareHint") + "</p>" + IX.data.modules.map((m) => '<div class="cmp"><strong>' + plain(L(m)) + "</strong>" + bar(tr("dayOne"), first[m.id], "before") + bar(tr("now"), cur[m.id]) + "</div>").join("") + "</div>";
      const weeks = {};
      DG.answers(S.events).filter((e) => e.m === "weekly").forEach((e) => { const w = weeks[e.d] || (weeks[e.d] = [0, 0]); w[0] += e.ok; w[1]++; });
      const wk = DG.weeklyStatus(S.events, today);
      h += '<div class="card"><h3>' + tr("weeklyHistory") + "</h3>" + Object.keys(weeks).sort().map((d) => bar('<span dir="ltr">' + esc(d) + "</span>", Math.round((100 * weeks[d][0]) / weeks[d][1]))).join("") + (wk.due ? "" : '<p class="muted">' + tr("weeklyNext", { n: wk.nextIn }) + "</p>") + "</div>";
    }
    const weak = DG.groups(IX, stats, today).weak.slice(0, 5);
    h += '<div class="card"><h3>' + tr("weakTopics") + "</h3>" + (weak.length ? weak.map((id) => topicRow(IX.topics[id], stats)).join("") : '<p class="muted">' + tr("noData") + "</p>") + "</div>";
    const miss = DG.answers(S.events).filter((e) => !e.ok && e.m !== "diag" && IX.items[e.q]).reverse().slice(0, 10);
    h += '<details class="card"><summary>' + tr("recentMistakes") + " (" + miss.length + ')</summary><ul class="plain">' + miss.map((e) => mistakeCard(IX.items[e.q], e)).join("") + "</ul></details>";
    return h + '<button class="link" data-act="signout">' + tr("signOut") + '</button> <button class="link" data-act="teacher">' + tr("teacher") + "</button>";
  }

  /* ---------- coach ---------- */
  function coachAnswer(kind) {
    const today = DG.dayKey(), stats = DG.topicStats(IX, S.events), g = DG.groups(IX, stats, today);
    const say = (text) => "<p>" + plain(text) + "</p>";
    const go = (label, act, id) => '<button class="btn small" data-act="' + act + '"' + (id ? ' data-id="' + id + '"' : "") + ">" + plain(label) + "</button>";
    if (!DG.diagDone(S.events)) return say(t("cDiag")) + go(t("diagStart"), "diag");
    const plan = DG.dailyPlan(IX, S.events, S.user.sid, today), wk = DG.weeklyStatus(S.events, today);
    const open = DG.openMistakes(IX, S.events);
    if (kind === "today") {
      const fLabel = DG.focusTopics(IX).length ? say(t("cFocus", { t: L(IX.data.focus.label) })) : "";
      let h = fLabel + (plan.left.length ? say(t("cDailyLeft", { n: plan.left.length, t: topicName(plan.focus) })) + go(t("dailyStart"), "daily") : say(t("cDailyDone")) + go(t("keepGoing"), "extra"));
      if (wk.due) h += say(t("cWeekly")) + go(t("weeklyStart"), "weekly");
      return h;
    }
    if (kind === "weak") {
      if (!g.weak.length) return say(g.fresh.length ? t("cNoWeak", { t: topicName(g.fresh[0]) }) : t("cNoWeakAll"));
      return say(t("cWeakIntro")) + g.weak.slice(0, 3).map((id) => '<button class="trow" data-act="topic" data-id="' + id + '"><span class="tname">' + plain(modName(IX.topics[id].module) + " · " + topicName(id)) + '</span><span class="num" dir="ltr">' + stats[id].mastery + "%</span></button>").join("") + say(t("cMistakes", { n: open.length }));
    }
    if (plan.left.length) return say(t("cRecDaily")) + go(t("dailyStart"), "daily");
    if (open.length >= 3) return say(t("cRecMistakes", { n: open.length })) + go(t("fixMistakes", { n: open.length }), "review");
    if (g.weak.length) return say(t("cRecRead", { t: topicName(g.weak[0]) })) + go(t("open"), "topic", g.weak[0]);
    if (g.fresh.length) return say(t("cRecNew", { t: topicName(g.fresh[0]) })) + go(t("open"), "topic", g.fresh[0]);
    return say(t("cNoWeakAll"));
  }
  function coachResults(q) {
    if (!q.trim()) return "";
    const list = IX.data.topics.filter((x) => matches(x, q.trim())).slice(0, 8);
    return list.length ? list.map((x) => '<button class="trow" data-act="topic" data-id="' + x.id + '"><span class="tname">' + plain(modName(x.module) + " · " + L(x)) + "</span></button>").join("") : '<p class="muted">' + tr("noResults") + "</p>";
  }
  function coachView() {
    if (!S.coach) return '<button class="fab" data-act="coach" aria-label="' + esc(t("coach")) + '">💬 ' + tr("coach") + "</button>";
    return '<div class="scrim" data-act="coachClose"></div><aside class="sheet" role="dialog" aria-label="' + esc(t("coach")) + '"><header><h3>' + tr("coach") + '</h3><button class="link" data-act="coachClose">✕ ' + tr("close") + '</button></header><p class="muted">' + tr("coachHello") + '</p><div class="chips">' +
      ["today", "weak", "rec"].map((k) => '<button class="chip btnchip' + (S.coach.kind === k ? " on" : "") + '" data-act="ask" data-k="' + k + '">' + tr({ today: "coachToday", weak: "coachWeak", rec: "coachRec" }[k]) + "</button>").join("") + "</div>" +
      (S.coach.kind ? '<div class="reply">' + coachAnswer(S.coach.kind) + "</div>" : "") +
      '<input class="field" id="coachSearch" type="search" dir="auto" placeholder="' + esc(t("coachSearch")) + '"><div id="coachResults"></div></aside>';
  }

  /* ---------- teacher ---------- */
  async function teacherLoad(pin) {
    S.teacher.busy = true; S.teacher.error = null; render();
    const r = await api("teacher", { pin });
    S.teacher.busy = false;
    if (!r.ok) { S.teacher.error = r.error; S.teacher.data = null; }
    else { S.teacher.data = r; S.teacher.pin = pin; }
    render();
  }
  function teacherView() {
    const T = S.teacher, top = '<header class="top"><button class="link" data-act="leaveTeacher">‹ ' + tr("back") + "</button>" + langBtn() + "</header>";
    if (!T.data) return top + '<main><div class="card"><h2>' + tr("tTitle") + '</h2><form data-form="teacher"><label>' + tr("tPin") + '</label><input id="tpin" class="field" type="password" dir="ltr" autocomplete="off">' + (T.error ? '<p class="error">' + plain(errText(T.error)) + "</p>" : "") + '<button class="btn"' + (T.busy ? " disabled" : "") + ">" + tr(T.busy ? "loading" : "tEnter") + "</button></form></div></main>";
    const today = DG.dayKey();
    const rows = T.data.students.map((s) => {
      const ev = T.data.events.filter((e) => e.sid === s.sid);
      return { s, ev, a: DG.activity(ev, today), diag: DG.diagDone(ev) };
    }).sort((a, b) => (b.a.last || 0) - (a.a.last || 0));
    let h = top + '<main class="wide"><h2>' + tr("tTitle") + '</h2><button class="btn small ghost" data-act="trefresh">' + tr("tRefresh") + "</button>";
    h += rows.map((r) => {
      const open = T.open === r.s.sid;
      const stat = (k, v) => "<span><em>" + tr(k) + '</em> <b dir="auto">' + v + "</b></span>";
      let out = '<div class="card student"><button class="shead" data-act="student" data-id="' + esc(r.s.sid) + '" aria-expanded="' + open + '"><strong dir="auto">' + esc(r.s.name) + "</strong><span>" + (open ? "▴" : "▾") + '</span></button><div class="stats">' +
        stat("tLast", r.a.last ? '<span dir="ltr">' + esc(DG.dayKey(r.a.last)) + "</span>" : tr("tNever")) + stat("tStreak", r.a.streak) + stat("days", r.a.days) + stat("minutes", r.a.minutes) + stat("answered", r.a.answered) + stat("accuracy", '<span dir="ltr">' + r.a.accuracy + "%</span>") + stat("tPlacement", tr(r.diag ? "tDone" : "tNotDone")) + "</div>";
      if (open) {
        const stats = DG.topicStats(IX, r.ev), weak = DG.groups(IX, stats, today).weak.slice(0, 5);
        const miss = DG.answers(r.ev).filter((e) => !e.ok && IX.items[e.q]).reverse().slice(0, 60);
        const fIds = DG.focusTopics(IX);
        if (fIds.length) out += "<h3>" + tr("tFocus") + "</h3>" + fIds.map((id) => bar(plain(topicName(id)), stats[id].mastery || 0)).join("");
        if (weak.length) out += "<h3>" + tr("tWeak") + "</h3>" + weak.map((id) => bar(plain(topicName(id)), stats[id].mastery)).join("");
        out += "<h3>" + tr("tMistakes") + "</h3>" + (miss.length ? '<ul class="plain">' + miss.map((e) => mistakeCard(IX.items[e.q], e, true)).join("") + "</ul>" : '<p class="muted">' + tr("tNoMistakes") + "</p>");
      }
      return out + "</div>";
    }).join("");
    const flags = T.data.events.filter((e) => e.m === "flag" && IX.items[e.q]);
    if (flags.length) h += '<div class="card warn"><h3>' + tr("tFlags") + '</h3><ul class="plain">' + flags.map((e) => { const s = T.data.students.find((x) => x.sid === e.sid); return '<li><code dir="ltr">' + esc(e.q) + '</code> · <span dir="auto">' + esc(s ? s.name : "") + "</span><div>" + md(L(IX.items[e.q].q)) + "</div></li>"; }).join("") + "</ul></div>";
    return h + "</main>";
  }

  /* ---------- render ---------- */
  const langBtn = () => '<button class="lang" data-act="lang" lang="' + (S.lang === "en" ? "he" : "en") + '">' + (S.lang === "en" ? "עברית" : "English") + "</button>";
  function render() {
    document.documentElement.lang = S.lang;
    document.documentElement.dir = S.lang === "he" ? "rtl" : "ltr";
    const focusId = document.activeElement && document.activeElement.id;
    let html;
    if (!IX) html = '<p class="boot">' + tr("loading") + "</p>";
    else if (S.view === "teacher") html = teacherView();
    else if (!S.user) html = '<header class="top">' + langBtn() + "</header>" + loginView();
    else if (S.view === "session") html = '<header class="top slim">' + langBtn() + "</header>" + questionView();
    else {
      const body = S.view === "learn" ? learnView() : S.view === "topic" ? topicView() : S.view === "progress" ? progressView() : todayView();
      const tab = (v, icon, k) => '<button data-act="' + v + '"' + (S.view === v || (v === "learn" && S.view === "topic") ? ' aria-current="page"' : "") + "><span>" + icon + "</span>" + tr(k) + "</button>";
      html = '<header class="top"><span class="brand" dir="ltr"><img src="icon.svg" alt="" width="28" height="28">DataGym</span><span id="sync" class="sync">' + tr(DEMO ? "demo" : S.sync) + "</span>" + langBtn() + "</header><main>" + body + "</main>" +
        '<nav class="tabs">' + tab("today", "🏋️", "navToday") + tab("learn", "📘", "navLearn") + tab("progress", "📈", "navProgress") + "</nav>" + coachView();
    }
    root.innerHTML = html;
    if (focusId) { const el = document.getElementById(focusId); if (el && el.tagName === "INPUT") el.focus(); }
  }
  function go(view) { S.view = view; S.session = null; S.coach = null; render(); window.scrollTo(0, 0); }

  const ACT = {
    lang() { S.lang = S.lang === "en" ? "he" : "en"; store.set("lang", S.lang); render(); },
    reload: () => loadRoster(),
    pick(d) { S.login.pick = S.login.students[+d.i]; S.login.error = null; render(); const p = document.getElementById("pin1"); if (p) p.focus(); },
    unpick() { delete S.login.pick; S.login.error = null; render(); },
    signout: () => signOut(),
    today: () => go("today"), learn: () => go("learn"), progress: () => go("progress"),
    home() { go("today"); queueSync(0); },
    topic(d) { S.topic = d.id; go("topic"); },
    diag: () => startSession("diag", []),
    daily() { startSession("daily", DG.dailyPlan(IX, S.events, S.user.sid, DG.dayKey()).left); },
    extra() { startSession("extra", DG.extraPlan(IX, S.events, S.user.sid, DG.dayKey()).items); },
    review() { startSession("review", DG.openMistakes(IX, S.events).slice(0, 10)); },
    weekly() {
      const today = DG.dayKey();
      const done = new Set(S.events.filter((e) => e.m === "weekly" && e.d === today).map((e) => e.q));
      const left = DG.weeklySet(IX, S.events, S.user.sid, today).filter((i) => !done.has(i.id));
      if (!left.length) { log("meta", null, 1, "", 0, "weekly_done"); return go("today"); }
      startSession("weekly", left);
    },
    practise(d) { startSession("topic", DG.topicSet(IX, S.events, d.id, DG.dayKey())); },
    choose(d) { const q = S.session.state; if (!q.checked) { q.choice = +d.k; render(); } },
    line(d) { S.session.state.picked.push(+d.k); render(); },
    unline(d) { const q = S.session.state; q.picked = q.picked.filter((k) => k !== +d.k); render(); },
    check: () => answer(false),
    idk: () => answer(true),
    next() { S.session.i++; nextQuestion(); },
    retry() { startSession("review", S.session.results.filter((r) => !r.ok).map((r) => r.item)); },
    flag() { const q = S.session.state; log("flag", q.item, 0, S.lang, 0); q.flagged = true; render(); },
    coach() { S.coach = { kind: null }; render(); },
    coachClose() { S.coach = null; render(); },
    ask(d) { S.coach.kind = d.k; render(); },
    teacher() { S.teacher = {}; S.coach = null; S.view = "teacher"; render(); },
    leaveTeacher() { S.teacher = {}; go("today"); },
    student(d) { S.teacher.open = S.teacher.open === d.id ? null : d.id; render(); },
    trefresh: () => teacherLoad(S.teacher.pin),
  };

  root.addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const fn = ACT[el.dataset.act];
    if (fn) { ev.preventDefault(); fn(el.dataset); }
  });
  root.addEventListener("input", (ev) => {
    const el = ev.target;
    if (el.id === "typed") {
      S.session.state.typed = el.value;
      const b = document.getElementById("checkBtn"); if (b) b.disabled = !el.value.trim();
    } else if (el.id === "search") { S.query = el.value; document.getElementById("list").innerHTML = learnList(); }
    else if (el.id === "coachSearch") document.getElementById("coachResults").innerHTML = coachResults(el.value);
  });
  root.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const f = ev.target.dataset.form;
    if (f === "pin") submitPin();
    else if (f === "code") { const v = document.getElementById("code").value.trim(); if (v) { store.set("code", v); loadRoster(); } }
    else if (f === "fill") { if (S.session.state.checked) ACT.next(); else answer(false); }
    else if (f === "teacher") teacherLoad(document.getElementById("tpin").value);
  });

  async function boot() {
    render();
    try {
      const r = await fetch("content/data.json?v=" + CFG.VERSION, { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      IX = DG.index(await r.json());
    } catch (e) {
      root.innerHTML = '<p class="boot">' + tr("offline") + "</p>";
      return;
    }
    if (location.hash === "#teacher") S.view = "teacher";
    if (S.user) { loadLocal(); render(); sync(true); }
    else loadRoster();
  }
  boot();
})();
