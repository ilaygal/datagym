/* DataGym engine: pure logic, no DOM. Everything is derived from the answer events.
   Event: {id, t (ms), d ("YYYY-MM-DD" local), q (item id), top, mod, m (mode), ok (0/1), a, s}
   Modes: diag | daily | extra | topic | review | weekly | meta | flag */
(function (root) {
  "use strict";
  const ANSWER_MODES = ["diag", "daily", "extra", "topic", "review", "weekly"];
  const DAILY_SIZE = 10;
  const DIAG_CAP = 10;      // max diagnostic questions per module
  const WEEK_GAP = 7;
  const LEVEL_W = { 1: 0.8, 2: 1, 3: 1.2 };

  function dayKey(ms) {
    const x = new Date(ms === undefined ? Date.now() : ms);
    const p = (n) => String(n).padStart(2, "0");
    return x.getFullYear() + "-" + p(x.getMonth() + 1) + "-" + p(x.getDate());
  }
  function dayDiff(a, b) { // whole days from a to b
    return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
  }
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = hash(String(seed));
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, r) {
    const a = arr.slice(), rand = r || Math.random;
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function index(data) {
    const items = {}, topics = {}, byTopic = {};
    data.topics.forEach((t, i) => { topics[t.id] = Object.assign({ order: i }, t); byTopic[t.id] = []; });
    data.items.forEach((it) => { items[it.id] = it; if (byTopic[it.topic]) byTopic[it.topic].push(it); });
    return { data, items, topics, byTopic };
  }

  function answers(events) {
    return events.filter((e) => ANSWER_MODES.includes(e.m)).sort((a, b) => a.t - b.t);
  }

  /* ---------- mastery ---------- */
  function topicStats(ix, events) {
    const out = {};
    Object.keys(ix.topics).forEach((id) => { out[id] = { n: 0, list: [], days: {}, last: null }; });
    answers(events).forEach((e) => {
      const s = out[e.top];
      if (!s) return;
      s.n++; s.list.push(e); s.days[e.d] = 1; s.last = e.d;
    });
    Object.keys(out).forEach((id) => {
      const s = out[id];
      const recent = s.list.slice(-8).reverse();
      let num = 0, den = 0;
      recent.forEach((e, k) => {
        const lvl = ix.items[e.q] ? ix.items[e.q].level : 2;
        const w = Math.pow(0.8, k) * LEVEL_W[lvl];
        num += w * (e.ok ? 1 : 0); den += w;
      });
      s.acc = den ? num / den : null;
      s.mastery = den ? Math.round(100 * s.acc * Math.min(1, 0.4 + 0.15 * s.n)) : null;
      const nDays = Object.keys(s.days).length;
      if (!s.n) s.status = "new";
      else if (s.acc >= 0.8 && s.n >= 4 && nDays >= 2) s.status = "mastered";
      else if (s.mastery < 50) s.status = "weak";
      else s.status = "learning";
      delete s.list;
    });
    return out;
  }

  function passed(ix, stats, id) {
    const s = stats[id];
    if (s.n) return s.mastery >= 50;
    // never tested, but a later topic that depends on it is already solid
    return Object.values(ix.topics).some((t) => t.pre.includes(id) && stats[t.id].n && stats[t.id].mastery >= 60);
  }
  function unlocked(ix, stats, id) {
    return stats[id].n > 0 || ix.topics[id].pre.every((p) => passed(ix, stats, p));
  }

  /* ---------- diagnostic (adaptive) ---------- */
  function diagDone(events) { return events.some((e) => e.m === "meta" && e.q === "diag_done"); }

  function diagNext(ix, events, sid) {
    if (diagDone(events)) return null;
    const diag = answers(events).filter((e) => e.m === "diag");
    const byItem = {};
    diag.forEach((e) => { byItem[e.q] = e; });
    const mods = ix.data.modules;
    for (let mi = 0; mi < mods.length; mi++) {
      const mod = mods[mi].id;
      const anchors = ix.data.topics.filter((t) => t.module === mod && t.diag);
      let asked = 0, failsInRow = 0;
      for (let ai = 0; ai < anchors.length; ai++) {
        const tid = anchors[ai].id;
        const pickLevel = (lvl) => {
          const pool = ix.byTopic[tid].filter((i) => i.level === lvl).sort((a, b) => (a.id < b.id ? -1 : 1));
          if (!pool.length) return null;
          const done = pool.find((i) => byItem[i.id]);
          return done || pool[Math.floor(rng(sid + tid + lvl)() * pool.length)];
        };
        const info = (item) => ({ item, module: mod, moduleIndex: mi, moduleCount: mods.length, number: diag.length + 1 });
        const first = pickLevel(2);
        if (!first) continue;
        if (!byItem[first.id]) { if (asked >= DIAG_CAP) break; return info(first); }
        asked++;
        const right = !!byItem[first.id].ok;
        const remaining = anchors.length - ai - 1;
        let second = null;
        if (!right) second = pickLevel(1);
        else if (asked + 1 + remaining <= DIAG_CAP) second = pickLevel(3);
        let secondOk = false;
        if (second) {
          if (!byItem[second.id]) { if (asked < DIAG_CAP) return info(second); }
          else { asked++; secondOk = !!byItem[second.id].ok; }
        }
        failsInRow = !right && !secondOk ? failsInRow + 1 : 0;
        if (failsInRow >= 2 || asked >= DIAG_CAP) break;
      }
    }
    return null;
  }

  /* ---------- item choice ---------- */
  function history(events) {
    const h = {};
    answers(events).forEach((e) => {
      const x = h[e.q] || (h[e.q] = { n: 0 });
      x.n++; x.lastOk = !!e.ok; x.lastDay = e.d; x.lastT = e.t;
    });
    return h;
  }
  function wantedLevel(s) {
    if (!s.n || s.mastery < 35) return 1;
    if (s.mastery < 70) return 2;
    return 3;
  }
  function rankItems(ix, tid, stats, hist, today, r) {
    const want = wantedLevel(stats[tid]);
    return shuffle(ix.byTopic[tid], r).map((it) => {
      const h = hist[it.id];
      let score;
      if (!h) score = 100;                                  // never seen
      else if (!h.lastOk && h.lastDay < today) score = 120; // mistake due again
      else if (!h.lastOk) score = 40;
      else score = Math.min(80, dayDiff(h.lastDay, today) * 10); // right: rest about a week
      score -= Math.abs(it.level - want) * 8;
      return { it, score };
    }).sort((a, b) => b.score - a.score).map((x) => x.it);
  }

  function groups(ix, stats, today) {
    const all = ix.data.topics.map((t) => t.id);
    const weak = all.filter((id) => stats[id].n && stats[id].status !== "mastered" && stats[id].mastery < 80)
      .sort((a, b) => stats[a].mastery - stats[b].mastery || ix.topics[a].order - ix.topics[b].order);
    const review = all.filter((id) => stats[id].n && !weak.includes(id) && stats[id].last < today)
      .sort((a, b) => (stats[a].last < stats[b].last ? -1 : stats[a].last > stats[b].last ? 1 : 0));
    // next new topics: first unlocked one of each module, modules with the lowest score first
    const score = moduleScores(ix, stats);
    const fresh = ix.data.modules.map((m) => ({
      m: m.id, id: all.find((id) => ix.topics[id].module === m.id && !stats[id].n && unlocked(ix, stats, id)),
    })).filter((x) => x.id).sort((a, b) => score[a.m] - score[b.m]).map((x) => x.id);
    return { weak, review, fresh };
  }

  /* Topics the instructor wants practised now (data.focus). Empty list = no focus. */
  function focusTopics(ix) {
    const list = (ix.data.focus && ix.data.focus.topics) || [];
    return list.filter((id) => ix.topics[id] && (ix.byTopic[id] || []).length);
  }
  // weakest first, untouched topics next to weak ones, mastered last; ties rotate with the seed
  function focusOrder(ix, stats, r) {
    return shuffle(focusTopics(ix), r).map((id) => {
      const s = stats[id];
      return { id, p: !s.n ? 0.35 : s.status === "mastered" ? 1.5 : s.acc };
    }).sort((a, b) => a.p - b.p).map((x) => x.id);
  }

  /* Build a practice set. `basis` decides the focus, so a daily set stays stable all day.
     With an instructor focus, about 70% comes from the focus topics and the rest follows
     the student's normal path through the other topics. */
  function buildSet(ix, basis, seed, today, size) {
    const r = rng(seed);
    const stats = topicStats(ix, basis);
    const hist = history(basis);
    let g = groups(ix, stats, today);
    const chosen = [], used = new Set();
    const take = (tid, n) => {
      for (const it of rankItems(ix, tid, stats, hist, today, r)) {
        if (n <= 0 || chosen.length >= size) break;
        if (used.has(it.id)) continue;
        used.add(it.id); chosen.push(it); n--;
      }
    };
    const fTopics = focusTopics(ix);
    let fOrder = [];
    if (fTopics.length) {
      const nFocus = Math.round(size * 0.7);
      const target = () => Math.min(size, nFocus);
      // due mistakes inside the focus first, then two questions from each of the weakest focus topics
      Object.keys(hist).filter((q) => ix.items[q] && fTopics.includes(ix.items[q].topic) && !hist[q].lastOk && hist[q].lastDay < today)
        .sort((a, b) => hist[a].lastT - hist[b].lastT).slice(0, 2)
        .forEach((q) => { used.add(q); chosen.push(ix.items[q]); });
      fOrder = focusOrder(ix, stats, r);
      for (let pass = 0; pass < 3 && chosen.length < target(); pass++) {
        for (const tid of fOrder) {
          const before = chosen.length;
          const room = target() - before;
          if (room <= 0) break;
          take(tid, Math.min(2, room));
          if (chosen.length === before) continue;
        }
      }
      // the normal path continues with the other topics
      const keep = (id) => !fTopics.includes(id);
      g = { weak: g.weak.filter(keep), review: g.review.filter(keep), fresh: g.fresh.filter(keep) };
    }
    const room = size - chosen.length;
    const nWeak = Math.round(room * 0.6), nReview = Math.round(room * 0.2);
    const focus = g.weak.slice(0, 2);
    focus.forEach((tid, i) => take(tid, i === 0 ? Math.ceil(nWeak / focus.length) : Math.floor(nWeak / focus.length)));
    // mistakes that are due, from any topic
    const due = Object.keys(hist).filter((q) => ix.items[q] && !hist[q].lastOk && hist[q].lastDay < today && !used.has(q))
      .sort((a, b) => hist[a].lastT - hist[b].lastT);
    due.slice(0, nReview).forEach((q) => { if (chosen.length < size) { used.add(q); chosen.push(ix.items[q]); } });
    let rev = nReview - Math.min(nReview, due.length);
    for (const tid of g.review) { if (rev <= 0) break; take(tid, 1); rev--; }
    for (const tid of g.fresh.slice(0, 2)) take(tid, 1);
    // top up: more weak topics, then new ones, then anything unlocked
    const rest = g.weak.slice(2).concat(g.fresh, g.review,
      ix.data.topics.map((t) => t.id).filter((id) => unlocked(ix, stats, id)));
    for (let pass = 1; pass <= 4 && chosen.length < size; pass++) {
      for (const tid of rest) { if (chosen.length >= size) break; take(tid, 1); }
    }
    // gentle order: shuffle, then easier questions first
    const ordered = shuffle(chosen, r).sort((a, b) => a.level - b.level);
    const focusTopic = fOrder[0] || g.weak[0] || g.fresh[0] || (ordered[0] && ordered[0].topic) || null;
    return { items: ordered, focus: focusTopic, weak: g.weak, fresh: g.fresh };
  }

  function dailyPlan(ix, events, sid, today) {
    const basis = events.filter((e) => e.d < today || e.m === "diag" || e.m === "meta");
    const set = buildSet(ix, basis, sid + "|" + today, today, DAILY_SIZE);
    const todays = events.filter((e) => e.m === "daily" && e.d === today);
    const doneIds = new Set(todays.map((e) => e.q));
    // never ask for more than one day's worth, even if the question bank changed during the day
    set.left = set.items.filter((i) => !doneIds.has(i.id)).slice(0, Math.max(0, set.items.length - doneIds.size));
    set.done = set.items.length - set.left.length;
    return set;
  }
  function extraPlan(ix, events, sid, today) {
    const today_ = new Set(events.filter((e) => e.d === today).map((e) => e.q));
    const trimmed = { data: ix.data, items: ix.items, topics: ix.topics, byTopic: {} };
    Object.keys(ix.byTopic).forEach((t) => { trimmed.byTopic[t] = ix.byTopic[t].filter((i) => !today_.has(i.id)); });
    let set = buildSet(trimmed, events, sid + "|x|" + events.length, today, 8);
    if (set.items.length < 5) set = buildSet(ix, events, sid + "|x|" + events.length, today, 8);
    return set;
  }
  function topicSet(ix, events, tid, today) {
    const stats = topicStats(ix, events), hist = history(events);
    return rankItems(ix, tid, stats, hist, today, rng(tid + events.length)).slice(0, 5).sort((a, b) => a.level - b.level);
  }
  function openMistakes(ix, events) {
    const h = history(events);
    return Object.keys(h).filter((q) => ix.items[q] && !h[q].lastOk).sort((a, b) => h[b].lastT - h[a].lastT).map((q) => ix.items[q]);
  }

  /* ---------- weekly check ---------- */
  function weeklyStatus(events, today) {
    const done = events.find((e) => e.m === "meta" && e.q === "diag_done");
    if (!done) return { due: false, inProgress: false, answered: 0 };
    const weekly = answers(events).filter((e) => e.m === "weekly");
    const marks = events.filter((e) => e.m === "meta" && e.q === "weekly_done").map((e) => e.d).sort();
    const last = marks.length ? marks[marks.length - 1] : done.d;
    const todayAnswered = weekly.filter((e) => e.d === today).length;
    const finishedToday = marks.includes(today);
    const due = !finishedToday && (dayDiff(last, today) >= WEEK_GAP || todayAnswered > 0);
    return { due, inProgress: due && todayAnswered > 0, answered: todayAnswered, nextIn: Math.max(0, WEEK_GAP - dayDiff(last, today)) };
  }
  function weeklySet(ix, events, sid, today) {
    const basis = events.filter((e) => !(e.m === "weekly" && e.d === today));
    const hist = history(basis), r = rng(sid + "|w|" + today), out = [];
    ix.data.modules.forEach((m) => {
      const anchors = shuffle(ix.data.topics.filter((t) => t.module === m.id && t.diag), r).slice(0, 2);
      anchors.forEach((t) => {
        const pool = shuffle(ix.byTopic[t.id], r).sort((a, b) =>
          ((hist[a.id] ? hist[a.id].lastT : 0) - (hist[b.id] ? hist[b.id].lastT : 0)) || Math.abs(a.level - 2) - Math.abs(b.level - 2));
        if (pool[0]) out.push(pool[0]);
      });
    });
    return out;
  }

  /* ---------- scores ---------- */
  // plain weighted accuracy over a module's anchor topics (untested = 0), so day 1 and now compare fairly
  function moduleScores(ix, stats) {
    const out = {};
    ix.data.modules.forEach((m) => {
      const anchors = ix.data.topics.filter((t) => t.module === m.id && t.diag);
      const sum = anchors.reduce((a, t) => a + (stats[t.id].acc || 0), 0);
      out[m.id] = anchors.length ? Math.round((100 * sum) / anchors.length) : 0;
    });
    return out;
  }
  function activity(events, today) {
    const ans = answers(events);
    const days = Array.from(new Set(ans.map((e) => e.d))).sort();
    let streak = 0;
    const set = new Set(days);
    let cur = Date.parse(today + "T00:00:00Z");
    const key = (ms) => new Date(ms).toISOString().slice(0, 10);
    if (!set.has(key(cur))) cur -= 864e5; // streak survives until the end of today
    while (set.has(key(cur))) { streak++; cur -= 864e5; }
    const right = ans.filter((e) => e.ok).length;
    const seconds = ans.reduce((a, e) => a + Math.min(180, e.s || 0), 0);
    return {
      answered: ans.length, right, accuracy: ans.length ? Math.round((100 * right) / ans.length) : 0,
      days: days.length, streak, minutes: Math.round(seconds / 60), last: ans.length ? ans[ans.length - 1].t : null,
    };
  }

  /* ---------- typed answers ---------- */
  function normalizeCode(s, sql) {
    const text = String(s).replace(/[‘’´`]/g, "'").replace(/[“”]/g, '"').trim().replace(/;+$/, "");
    // split into quoted and unquoted parts; only unquoted parts are reformatted
    const parts = text.split(/('[^']*'|"[^"]*")/);
    return parts.map((p, i) => {
      if (i % 2) return sql ? p : "'" + p.slice(1, -1) + "'";
      let x = p.replace(/\s+/g, " ").replace(/ ?([()\[\]{},=<>!+\-*\/%:.|]) ?/g, "$1");
      return sql ? x.toLowerCase() : x;
    }).join("").trim();
  }
  function checkTyped(item, given) {
    const sql = item.module === "sql";
    const g = normalizeCode(given, sql);
    return g !== "" && item.accept.some((a) => normalizeCode(a, sql) === g);
  }

  const api = {
    DAILY_SIZE, ANSWER_MODES, dayKey, dayDiff, rng, shuffle, index, answers, topicStats, passed, unlocked,
    diagNext, diagDone, history, buildSet, focusTopics, dailyPlan, extraPlan, topicSet, openMistakes, weeklyStatus,
    weeklySet, moduleScores, activity, groups, normalizeCode, checkTyped,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.DG = api;
})(typeof window !== "undefined" ? window : globalThis);
