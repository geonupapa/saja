(() => {
  "use strict";

  const STORE_KEY = "saja-english-v1";
  let shell = null;

  // ---------- 유틸 ----------
  const esc = (s) => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const escReg = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pick = (arr, n) => shuffle(arr).slice(0, n);

  const dateStrOf = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayStr = () => dateStrOf(new Date());
  const nowTimeStr = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };
  const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
  function parseLocalDate(str) {
    const [y, m, d] = String(str).split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }
  function shortDateKo(str) {
    const d = parseLocalDate(str);
    return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`;
  }
  function longDateKo(str) {
    const d = parseLocalDate(str);
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
  }

  function defaultWeekTitle() {
    const d = new Date();
    const weekOfMonth = Math.ceil((d.getDate() + new Date(d.getFullYear(), d.getMonth(), 1).getDay()) / 7);
    return `${d.getMonth() + 1}월 ${weekOfMonth}주차`;
  }

  function detectKind(en, explicit) {
    if (explicit === "word" || explicit === "idiom") return explicit;
    return /\s/.test(en.trim()) ? "idiom" : "word";
  }

  function wordKey(weekId, en) {
    return `${weekId}::${en.trim().toLowerCase()}`;
  }

  // ---------- 저장 ----------
  const fresh = () => ({
    activeWeekId: null,
    sheetUrl: "",
    sheetEditUrl: "",
    sheetWeeks: [],
    sheetSyncedAt: 0,
    customWeeks: [],
    hiddenBuiltins: [],
    completed: {},
    dailyTests: {},
    seen: {},
    known: {},
    weak: {},
    stars: 0,
    pos: {},
  });

  let state = load();

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && typeof s === "object") {
        const merged = Object.assign(fresh(), s);
        if (!Array.isArray(merged.sheetWeeks)) merged.sheetWeeks = [];
        if (!Array.isArray(merged.customWeeks)) merged.customWeeks = [];
        if (!Array.isArray(merged.hiddenBuiltins)) merged.hiddenBuiltins = [];
        if (typeof merged.sheetUrl !== "string") merged.sheetUrl = "";
        if (typeof merged.sheetEditUrl !== "string") merged.sheetEditUrl = "";
        if (!merged.dailyTests || typeof merged.dailyTests !== "object") merged.dailyTests = {};
        // 틀린(weak) 단어가 외움(known)에도 남아있던 기존 상태 자동 보정
        Object.keys(merged.weak || {}).forEach((k) => { delete merged.known[k]; });
        return merged;
      }
    } catch (e) { /* 무시 */ }
    return fresh();
  }

  function recordDailyTest({ weekId, weekTitle, score, total, pass, wrongTerms = [] }) {
    const d = todayStr();
    const attempt = { time: nowTimeStr(), weekId, weekTitle, score, total, pass, wrongs: wrongTerms };
    const prev = state.dailyTests[d];
    const attempts = prev && Array.isArray(prev.attempts) ? prev.attempts.slice() : [];
    attempts.push(attempt);

    const prevRatio = prev && prev.total ? prev.score / prev.total : -1;
    const curRatio = total ? score / total : 0;
    const isBetter = !prev || (pass && !prev.pass) || (pass === prev.pass && curRatio >= prevRatio);

    state.dailyTests[d] = {
      date: d,
      weekId,
      weekTitle,
      score,
      total,
      pass,
      bestScore: isBetter ? score : (prev.bestScore ?? prev.score),
      bestTotal: isBetter ? total : (prev.bestTotal ?? prev.total),
      bestPass: !!(pass || (prev && (prev.bestPass ?? prev.pass))),
      wrongs: wrongTerms,
      attempts,
    };
  }

  function isDayPassed(rec) {
    return !!(rec && (rec.bestPass !== undefined ? rec.bestPass : rec.pass));
  }

  function getDailyStreak() {
    let streak = 0;
    const cur = new Date();
    const todayRec = state.dailyTests[dateStrOf(cur)];
    if (!isDayPassed(todayRec)) {
      cur.setDate(cur.getDate() - 1);
    }
    while (true) {
      const rec = state.dailyTests[dateStrOf(cur)];
      if (isDayPassed(rec)) {
        streak += 1;
        cur.setDate(cur.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  function getRecentDates(days = 14) {
    const out = [];
    const base = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
      out.push(dateStrOf(d));
    }
    return out;
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 무시 */ }
  }

  // ---------- 구글 시트 CSV 연동 ----------
  let sheetSyncing = false;
  let sheetStatusMsg = "";
  let sheetStatusOk = true;

  function getConfiguredSheetUrl() {
    const localUrl = (state.sheetUrl || "").trim();
    if (localUrl) return localUrl;
    const builtinUrl = typeof GOOGLE_SHEET_CSV_URL !== "undefined" ? String(GOOGLE_SHEET_CSV_URL || "").trim() : "";
    return builtinUrl;
  }

  function getConfiguredSheetEditUrl() {
    const localEdit = (state.sheetEditUrl || "").trim();
    if (localEdit) return localEdit;
    const builtinEdit = typeof GOOGLE_SHEET_EDIT_URL !== "undefined" ? String(GOOGLE_SHEET_EDIT_URL || "").trim() : "";
    if (builtinEdit) return builtinEdit;
    const csvUrl = getConfiguredSheetUrl();
    const m = csvUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    if (m && m[1] !== "e") return `https://docs.google.com/spreadsheets/d/${m[1]}/edit`;
    return "";
  }

  function normalizeSheetUrl(input) {
    const raw = String(input || "").trim();
    if (!raw) return "";
    let u;
    try {
      u = new URL(raw);
    } catch (e) {
      throw new Error("올바른 인터넷 주소(https://...)를 입력해 주세요.");
    }
    if (!/^https?:$/i.test(u.protocol)) throw new Error("https:// 주소를 입력해 주세요.");

    // 구글 시트 링크 자동 변환
    if (u.hostname.includes("docs.google.com") && u.pathname.includes("/spreadsheets/")) {
      // 1) 웹에 게시 링크 (/d/e/2PACX-.../pubhtml 또는 /pub)
      if (/\/pubhtml\/?$/i.test(u.pathname)) {
        u.pathname = u.pathname.replace(/\/pubhtml\/?$/i, "/pub");
        u.searchParams.set("output", "csv");
        return u.toString();
      }
      if (/\/pub\/?$/i.test(u.pathname)) {
        u.searchParams.set("output", "csv");
        return u.toString();
      }
      // 2) 일반 공유 링크 (/d/<SPREADSHEET_ID>/edit...)
      const idMatch = u.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
      if (idMatch && idMatch[1] !== "e") {
        const gidMatch = (u.hash || "").match(/gid=(\d+)/) || (u.search || "").match(/gid=(\d+)/);
        const out = new URL(`https://docs.google.com/spreadsheets/d/${idMatch[1]}/gviz/tq`);
        out.searchParams.set("tqx", "out:csv");
        if (gidMatch) out.searchParams.set("gid", gidMatch[1]);
        return out.toString();
      }
    }
    return u.toString();
  }

  function parseCSV(text) {
    const src = String(text || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i += 1; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && src[i + 1] === "\n") i += 1;
        row.push(field);
        field = "";
        if (row.some((c) => c.trim() !== "")) rows.push(row);
        row = [];
      } else {
        field += ch;
      }
    }
    row.push(field);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    return rows;
  }

  function parseSheetCSV(text) {
    const rows = parseCSV(text);
    if (!rows.length) return [];

    // 헤더 행 자동 판별 (주차/week, 영어/단어/word, 뜻/의미/meaning, 예문/example, 종류/type)
    let startIdx = 0;
    let colWeek = 0, colEn = 1, colKo = 2, colEx = 3, colKind = 4;
    let hasWeekCol = true;

    const header = rows[0].map((c) => c.trim().toLowerCase());
    const findCol = (patterns) => header.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));
    const hWeek = findCol(["주차", "단원", "제목", "week", "unit", "title", "그룹"]);
    const hEn = findCol(["영어", "단어", "숙어", "표현", "english", "word", "term", "idiom"]);
    const hKo = findCol(["뜻", "의미", "해석", "한국어", "한글", "meaning", "korean", "ko"]);
    const hEx = findCol(["예문", "문장", "example", "sentence"]);
    const hKind = findCol(["종류", "구분", "분류", "kind", "type"]);

    if (hEn !== -1 && hKo !== -1) {
      startIdx = 1;
      hasWeekCol = hWeek !== -1;
      colWeek = hWeek;
      colEn = hEn;
      colKo = hKo;
      colEx = hEx;
      colKind = hKind;
    } else if (rows[0].length <= 2) {
      // 2열 시트 (영어, 뜻)
      hasWeekCol = false;
      colWeek = -1;
      colEn = 0;
      colKo = 1;
      colEx = -1;
      colKind = -1;
    }

    const weekMap = new Map();
    let lastWeekTitle = "";

    for (let i = startIdx; i < rows.length; i++) {
      const r = rows[i];
      const en = String(r[colEn] || "").trim();
      const ko = String(r[colKo] || "").trim();
      if (!en || !ko) continue;

      let wTitle = hasWeekCol && colWeek >= 0 ? String(r[colWeek] || "").trim() : "";
      if (wTitle) lastWeekTitle = wTitle;
      else wTitle = lastWeekTitle || "구글 시트 단어장";

      const ex = colEx >= 0 ? String(r[colEx] || "").trim() : "";
      const rawKind = colKind >= 0 ? String(r[colKind] || "").trim().toLowerCase() : "";
      let kind;
      if (rawKind === "word" || rawKind === "단어") kind = "word";
      else if (rawKind === "idiom" || rawKind === "숙어") kind = "idiom";
      else kind = detectKind(en);

      if (!weekMap.has(wTitle)) weekMap.set(wTitle, { title: wTitle, words: [], seen: new Set() });
      const bucket = weekMap.get(wTitle);
      const dupKey = en.toLowerCase();
      if (bucket.seen.has(dupKey)) continue;
      bucket.seen.add(dupKey);
      bucket.words.push([en, ko, ex, kind]);
    }

    // 시트 아래쪽에 새 주차를 추가하는 경우가 많으므로 최신 주차가 위로 오게 역순 정렬
    return Array.from(weekMap.values())
      .filter((b) => b.words.length > 0)
      .reverse()
      .map((b) => ({
        id: `sheet:${b.title}`,
        title: b.title,
        words: b.words,
      }));
  }

  function formatSyncTime(ts) {
    if (!ts) return "아직 동기화 기록 없음";
    const diff = Math.floor((Date.now() - ts) / 1000);
    if (diff < 60) return "방금 전";
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  async function syncGoogleSheet({ urlOverride, silent = false } = {}) {
    const rawUrl = urlOverride !== undefined ? urlOverride : getConfiguredSheetUrl();
    if (!rawUrl) return { ok: false, msg: "연결된 구글 시트 주소가 없어요." };
    if (sheetSyncing) return { ok: false, msg: "이미 불러오는 중이에요." };

    let fetchUrl;
    try {
      fetchUrl = normalizeSheetUrl(rawUrl);
    } catch (err) {
      sheetStatusOk = false;
      sheetStatusMsg = err.message;
      return { ok: false, msg: err.message };
    }

    sheetSyncing = true;
    if (!silent) {
      sheetStatusOk = true;
      sheetStatusMsg = "구글 시트에서 단어를 불러오는 중...";
      renderIfActive();
    }

    try {
      const bust = new URL(fetchUrl);
      bust.searchParams.set("_t", String(Date.now()));
      const res = await fetch(bust.toString(), { cache: "no-store" });
      if (!res.ok) throw new Error(`시트를 불러오지 못했어요 (오류 ${res.status}). '웹에 게시(CSV)'로 공개되어 있는지 확인해 주세요.`);
      const text = await res.text();
      if (/^\s*<!doctype html|^\s*<html/i.test(text)) {
        throw new Error("CSV가 아닌 웹페이지가 열렸어요. 구글 시트에서 '웹에 게시 → CSV'로 설정하거나 링크 공개를 확인해 주세요.");
      }
      const parsedWeeks = parseSheetCSV(text);
      if (!parsedWeeks.length) {
        throw new Error("시트에서 단어를 찾지 못했어요. '주차 | 영어 | 뜻 | 예문' 형식으로 입력되어 있는지 확인해 주세요.");
      }

      const prevIds = new Set(state.sheetWeeks.map((w) => w.id));
      const newestNew = parsedWeeks.find((w) => !prevIds.has(w.id));

      state.sheetWeeks = parsedWeeks;
      state.sheetSyncedAt = Date.now();
      // 새 주차가 추가되었으면 자동으로 그 주차 선택 (퀴즈 중이 아닐 때)
      if (newestNew && !(mode === "quiz" && quiz && !quiz.ended)) {
        state.activeWeekId = newestNew.id;
      }
      save();

      const totalWords = parsedWeeks.reduce((sum, w) => sum + w.words.length, 0);
      sheetStatusOk = true;
      sheetStatusMsg = `✅ ${parsedWeeks.length}개 주차(${totalWords}개 단어)를 불러왔어요!`;
      return { ok: true, weeks: parsedWeeks.length, words: totalWords, msg: sheetStatusMsg };
    } catch (err) {
      sheetStatusOk = false;
      sheetStatusMsg = err.message || "구글 시트 연결에 실패했어요. 인터넷 연결과 공개 설정을 확인해 주세요.";
      return { ok: false, msg: sheetStatusMsg };
    } finally {
      sheetSyncing = false;
      if (!(mode === "quiz" && quiz && !quiz.ended)) renderIfActive();
    }
  }

  function renderIfActive() {
    if (!shell) return;
    if (shell.getSubject && shell.getSubject() === "english") render();
  }

  function syncIfStale(force = false) {
    const url = getConfiguredSheetUrl();
    if (!url) return;
    const age = Date.now() - (state.sheetSyncedAt || 0);
    if (!force && state.sheetWeeks.length && age < 2 * 60 * 1000) return;
    syncGoogleSheet({ silent: true });
  }

  // ---------- 주차/단어 데이터 통합 (구글시트 + 방식 1 + 방식 3) ----------
  function normalizeWeek(raw, source) {
    const words = (raw.words || []).map((entry) => {
      let en, ko, ex = "", kind;
      if (Array.isArray(entry)) {
        [en, ko, ex = "", kind] = entry;
      } else {
        ({ en, ko, ex = "", kind } = entry);
      }
      en = String(en || "").trim();
      ko = String(ko || "").trim();
      ex = String(ex || "").trim();
      if (!en || !ko) return null;
      return {
        key: wordKey(raw.id, en),
        weekId: raw.id,
        weekTitle: raw.title,
        en,
        ko,
        ex,
        kind: detectKind(en, kind),
      };
    }).filter(Boolean);
    return {
      id: raw.id,
      title: String(raw.title || "이름 없는 주차").trim(),
      source,
      words,
    };
  }

  function getWeeks() {
    const hidden = new Set(state.hiddenBuiltins);
    const sheet = state.sheetWeeks.map((w) => normalizeWeek(w, "sheet")).filter((w) => w.words.length);
    const custom = state.customWeeks.map((w) => normalizeWeek(w, "custom")).filter((w) => w.words.length);
    const builtinList = typeof BUILTIN_ENGLISH_WEEKS !== "undefined" ? BUILTIN_ENGLISH_WEEKS : [];
    const builtin = builtinList
      .filter((w) => !hidden.has(w.id))
      .map((w) => normalizeWeek(w, "builtin"))
      .filter((w) => w.words.length);
    return [...sheet, ...custom, ...builtin];
  }

  function getActiveWeek() {
    const weeks = getWeeks();
    if (!weeks.length) return null;
    const found = weeks.find((w) => w.id === state.activeWeekId);
    if (found) return found;
    state.activeWeekId = weeks[0].id;
    save();
    return weeks[0];
  }

  function getAllWords() {
    return getWeeks().flatMap((w) => w.words);
  }

  function findWordByKey(key) {
    return getAllWords().find((w) => w.key === key) || null;
  }

  // ---------- 일괄 입력 파서 ----------
  function parseWordLines(text) {
    const lines = String(text || "").split(/\r?\n/);
    const out = [];
    const seen = new Set();

    for (let raw of lines) {
      let line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("//")) continue;
      // 번호나 불릿 제거: "1. apple - 사과", "1) apple / 사과", "- apple : 사과"
      line = line.replace(/^(?:\d+\s*[.)]\s*|[-•*·]\s+)/, "").trim();
      if (!line) continue;

      let en = "", ko = "", ex = "";

      if (line.includes("\t")) {
        const parts = line.split(/\t+/).map((s) => s.trim()).filter(Boolean);
        [en = "", ko = "", ...ex] = parts;
        ex = Array.isArray(ex) ? ex.join(" ") : "";
      } else if (line.includes("|")) {
        const parts = line.split("|").map((s) => s.trim());
        en = parts[0] || "";
        ko = parts[1] || "";
        ex = parts.slice(2).join(" / ").trim();
      } else {
        const slashParts = line.split("/").map((s) => s.trim());
        const firstIsEn = slashParts.length >= 2 && /[A-Za-z]/.test(slashParts[0]) && !/[가-힣]/.test(slashParts[0]);
        if (firstIsEn) {
          en = slashParts[0];
          ko = slashParts[1];
          ex = slashParts.slice(2).join(" / ").trim();
        } else {
          // "apple - 사과", "give up : 포기하다", "wake up = 일어나다"
          const sepMatch = line.match(/^(.+?)\s+(?:-|–|—)\s+(.+)$/) || line.match(/^([^:=]+?)\s*[:=]\s*(.+)$/);
          if (sepMatch) {
            en = sepMatch[1].trim();
            ko = sepMatch[2].trim();
          } else {
            // "wake up 일어나다" (영문 뒤 공백 + 한글)
            const spMatch = line.match(/^([A-Za-z0-9'’.,!?~\- ]+?)\s+([가-힣~([].*)$/);
            if (spMatch) {
              en = spMatch[1].trim();
              ko = spMatch[2].trim();
            }
          }
        }
      }

      if (!en || !ko) continue;
      const dupKey = en.toLowerCase();
      if (seen.has(dupKey)) continue;
      seen.add(dupKey);
      out.push({ en, ko, ex, kind: detectKind(en) });
    }
    return out;
  }

  function formatWordsForEditor(words) {
    return words.map((w) => (w.ex ? `${w.en} / ${w.ko} / ${w.ex}` : `${w.en} / ${w.ko}`)).join("\n");
  }

  // ---------- 공유 링크 인코딩/디코딩 (#en-import=...) ----------
  function bytesToB64Url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function b64UrlToBytes(str) {
    const pad = str.length % 4 ? "=".repeat(4 - (str.length % 4)) : "";
    const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function compressBytes(bytes) {
    if (typeof CompressionStream === "undefined") return null;
    try {
      const cs = new CompressionStream("deflate-raw");
      const writer = cs.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      return new Uint8Array(buf);
    } catch (e) {
      return null;
    }
  }

  async function decompressBytes(bytes) {
    if (typeof DecompressionStream === "undefined") throw new Error("압축 해제를 지원하지 않는 브라우저예요.");
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function encodeWeekShareUrl(week) {
    const payload = {
      v: 1,
      t: week.title,
      w: week.words.map((x) => (x.ex ? [x.en, x.ko, x.ex] : [x.en, x.ko])),
    };
    const rawBytes = new TextEncoder().encode(JSON.stringify(payload));
    const compressed = await compressBytes(rawBytes);
    const code = compressed && compressed.length < rawBytes.length
      ? `z:${bytesToB64Url(compressed)}`
      : `u:${bytesToB64Url(rawBytes)}`;
    const base = (location.href || `${location.origin}${location.pathname}`).split("#")[0];
    return `${base}#en-import=${code}`;
  }

  async function decodeWeekShareCode(input) {
    let raw = String(input || "").trim();
    const idx = raw.indexOf("#en-import=");
    if (idx !== -1) raw = raw.slice(idx + "#en-import=".length);
    else if (raw.startsWith("en-import=")) raw = raw.slice("en-import=".length);
    raw = raw.split("&")[0].trim();

    let mode = "u";
    let body = raw;
    if (raw.startsWith("z:") || raw.startsWith("u:")) {
      mode = raw[0];
      body = raw.slice(2);
    }
    if (!body) throw new Error("공유 코드가 비어 있어요.");

    let bytes = b64UrlToBytes(body);
    if (mode === "z") bytes = await decompressBytes(bytes);
    const json = JSON.parse(new TextDecoder().decode(bytes));
    if (!json || typeof json.t !== "string" || !Array.isArray(json.w) || !json.w.length) {
      throw new Error("올바른 단어장 형식이 아니에요.");
    }
    const words = json.w.slice(0, 200).map((entry) => {
      if (!Array.isArray(entry)) return null;
      const en = String(entry[0] || "").trim();
      const ko = String(entry[1] || "").trim();
      const ex = String(entry[2] || "").trim();
      if (!en || !ko) return null;
      return { en, ko, ex, kind: detectKind(en) };
    }).filter(Boolean);

    if (!words.length) throw new Error("단어가 하나도 들어있지 않아요.");
    return { title: json.t.trim().slice(0, 60) || defaultWeekTitle(), words };
  }

  // ---------- 화면 상태 ----------
  let view = "today"; // today | review | stamps
  let mode = "cards"; // cards | quiz
  let flipped = false;
  let quiz = null;
  let reviewFilter = "all"; // all | weak | word | idiom
  let modalWord = null;
  let modalFlipped = false;
  let pendingImport = null;

  // 보호자 메뉴 내부 상태
  let pView = "list"; // list | sheet | form | share | import-manual
  let pEditId = null;
  let pFormTitle = "";
  let pFormText = "";
  let pSheetInput = "";
  let pSheetEditInput = "";
  let pSheetCopied = false;
  let pShareUrl = "";
  let pShareTitle = "";
  let pShareCopied = false;
  let pNotice = "";

  // ---------- 카드 렌더링 ----------
  function enSizeClass(en) {
    if (en.length >= 18) return "xlong";
    if (en.length >= 12) return "long";
    return "";
  }

  function highlightExample(ex, en) {
    const safeEx = esc(ex);
    if (!en) return safeEx;
    try {
      const re = new RegExp(`(${escReg(esc(en))})`, "gi");
      return safeEx.replace(re, "<mark>$1</mark>");
    } catch (e) {
      return safeEx;
    }
  }

  function cardHTML(it, { num, isFlipped, showActions }) {
    const canSpeak = shell.canSpeak;
    const badge = it.kind === "idiom"
      ? `<span class="kind-badge idiom">💬 숙어</span>`
      : `<span class="kind-badge word">🔤 단어</span>`;
    const spkEn = canSpeak
      ? `<button class="speak en-speak" data-act="en-say" data-key="${esc(it.key)}" aria-label="영어 발음 듣기">🔊</button>`
      : "";
    const spkEx = canSpeak && it.ex
      ? `<button class="mini-speak" data-act="en-say-ex" data-key="${esc(it.key)}" aria-label="예문 듣기">🔊 듣기</button>`
      : "";
    const exBox = it.ex
      ? `<div class="box ex">
           <div class="box-head"><h4>✏️ 예문</h4>${spkEx}</div>
           <p class="en-ex">${highlightExample(it.ex, it.en)}</p>
         </div>`
      : "";
    const modalToggle = showActions ? `
      <div class="row" style="margin-top:auto;padding-top:6px">
        <button class="btn small ${state.weak[it.key] ? "again" : ""}" data-act="en-modal-weak" data-key="${esc(it.key)}">🤔 헷갈려요</button>
        <button class="btn small ${state.known[it.key] ? "good" : ""}" data-act="en-modal-know" data-key="${esc(it.key)}">😊 외웠어요</button>
      </div>` : "";

    return `
      <div class="card-wrap">
        <div class="card en-card ${isFlipped ? "flipped" : ""}" data-act="en-flip" role="button" aria-label="카드 뒤집기">
          <div class="face front">
            ${num ? `<span class="card-num">${esc(num)}</span>` : ""}
            ${spkEn}
            <div class="en-badge-row">${badge}</div>
            <div class="en-term ${enSizeClass(it.en)}">${esc(it.en)}</div>
            <div class="tap-hint">👆 카드를 누르면 뜻이 나와요</div>
          </div>
          <div class="face back">
            <div class="back-head">
              <div class="back-title en-back-title">${esc(it.en)}</div>
              ${spkEn}
            </div>
            <div class="en-badge-row left">${badge} <span class="muted" style="font-size:14px">${esc(it.weekTitle)}</span></div>
            <div class="box mean en-mean"><h4>💡 이런 뜻이에요</h4><p>${esc(it.ko)}</p></div>
            ${exBox}
            ${modalToggle}
          </div>
        </div>
      </div>`;
  }

  // ---------- 이번 주 공부 ----------
  function renderToday() {
    if (mode === "quiz") return renderQuiz();

    const weeks = getWeeks();
    const week = getActiveWeek();

    if (!week) {
      shell.$app.innerHTML = `
        <div class="panel">
          <div class="huge">📝</div>
          <h2>아직 등록된 영어 단어가 없어요</h2>
          <p>보호자 메뉴에서 이번 주 영어 단어와 숙어를 입력해 주세요!</p>
        </div>
        <button class="btn primary block" data-act="en-open-parent">🔒 보호자 메뉴에서 단어 추가하기</button>`;
      return;
    }

    const items = week.words;
    const rawPos = state.pos[week.id] || 0;
    const pos = Math.max(0, Math.min(rawPos, items.length - 1));
    state.pos[week.id] = pos;
    const it = items[pos];
    const knownCount = items.filter((x) => state.known[x.key]).length;
    const seenCount = items.filter((x) => state.seen[x.key]).length;
    const done = state.completed[week.id];

    const weekOptions = weeks.map((w) => {
      const mark = state.completed[w.id] ? "🏅 " : "";
      return `<option value="${esc(w.id)}" ${w.id === week.id ? "selected" : ""}>${mark}${esc(w.title)} (${w.words.length})</option>`;
    }).join("");

    const dots = items.map((x, i) => {
      const cls = state.known[x.key] ? "known" : state.weak[x.key] ? "weak-dot" : state.seen[x.key] ? "seen" : "";
      return `<button class="dot sm ${cls} ${i === pos ? "current" : ""}" data-act="en-goto" data-i="${i}" aria-label="${i + 1}번째 단어">${state.known[x.key] ? "✓" : i + 1}</button>`;
    }).join("");

    const canQuiz = items.length >= 2;
    const pct = items.length ? Math.round((knownCount / items.length) * 100) : 0;
    const hasSheet = !!getConfiguredSheetUrl();
    const today = todayStr();
    const todayRec = state.dailyTests[today];
    const weekAttempts = todayRec && Array.isArray(todayRec.attempts)
      ? todayRec.attempts.filter((a) => a.weekId === week.id)
      : [];
    const latestWeekTry = weekAttempts.length ? weekAttempts[weekAttempts.length - 1] : null;
    const weekPassedToday = weekAttempts.some((a) => a.pass);

    const todayBadge = latestWeekTry
      ? (latestWeekTry.pass
        ? `<div class="daily-banner done">🏅 <b>오늘(${shortDateKo(today)}) 시험 통과!</b> 최근 <b>${latestWeekTry.score}/${latestWeekTry.total}점</b> (${weekAttempts.length}회)</div>`
        : `<div class="daily-banner retry">💪 <b>오늘(${shortDateKo(today)}) 최근 ${latestWeekTry.score}/${latestWeekTry.total}점</b>${weekPassedToday ? " (오늘 통과함)" : " · 다시 도전해 봐요!"}</div>`)
      : `<div class="daily-banner todo">📅 <b>오늘(${shortDateKo(today)}) ${esc(week.title)} 시험</b>을 아직 안 봤어요!</div>`;

    const quizBtnLabel = !canQuiz
      ? "🔒 단어가 2개 이상 있어야 시험이 열려요"
      : latestWeekTry
        ? `🎯 오늘 시험 다시 보기 (${items.length}문제 · 최근 ${latestWeekTry.score}/${latestWeekTry.total}점)`
        : `🎯 오늘의 영어 시험 보기! (${items.length}문제)`;

    shell.$app.innerHTML = `
      <div class="week-bar">
        <select class="week-select" data-act="en-week-select" aria-label="주차 선택">${weekOptions}</select>
        ${hasSheet ? `<button class="icon-btn sync-btn ${sheetSyncing ? "spinning" : ""}" data-act="en-sync-sheet" title="구글 시트 새로고침" aria-label="구글 시트 새로고침" ${sheetSyncing ? "disabled" : ""}>🔄</button>` : ""}
      </div>
      ${todayBadge}
      <div class="week-meta">
        <span>${done ? `🏅 주간 통과 (${done.score}/${done.total})` : `👀 ${seenCount}/${items.length} 확인`} · 😊 ${knownCount}/${items.length} 외움</span>
        <div class="mini-bar"><i style="width:${pct}%"></i></div>
      </div>
      <div class="progress compact">${dots}</div>
      ${cardHTML(it, { num: `${pos + 1} / ${items.length}`, isFlipped: flipped, showActions: false })}
      <div id="enCardControls">
        ${renderCardControls(pos, items.length)}
      </div>
      <div class="row">
        <button class="btn block ${canQuiz ? "primary" : "lock"}" data-act="en-start-quiz" ${canQuiz ? "" : "disabled"}>
          ${quizBtnLabel}
        </button>
      </div>`;
  }

  function renderCardControls(pos, len) {
    if (flipped) {
      return `
        <div class="row">
          <button class="btn again" data-act="en-weak">🔁 다시 볼래요</button>
          <button class="btn good" data-act="en-know">😊 외웠어요!</button>
        </div>`;
    }
    return `
      <div class="row">
        <button class="btn nav-arrow" data-act="en-prev" ${pos === 0 ? "disabled" : ""} aria-label="이전 카드">◀</button>
        <button class="btn primary" data-act="en-flip">🙌 뜻 보기</button>
        <button class="btn nav-arrow" data-act="en-next" ${pos === len - 1 ? "disabled" : ""} aria-label="다음 카드">▶</button>
      </div>`;
  }

  function moveCard(delta) {
    const week = getActiveWeek();
    if (!week) return;
    const n = week.words.length;
    const cur = state.pos[week.id] || 0;
    state.pos[week.id] = Math.max(0, Math.min(n - 1, cur + delta));
    flipped = false;
    save();
    render();
  }

  // ---------- 퀴즈 ----------
  function makeQuestion(it, pool) {
    const others = pool.filter((x) => x.key !== it.key && x.en.toLowerCase() !== it.en.toLowerCase());
    const choiceCount = Math.min(3, others.length + 1);
    const wrongCount = choiceCount - 1;

    const types = ["en2ko", "ko2en"];
    if (shell.canSpeak) types.push("listen");
    if (it.ex && new RegExp(escReg(it.en), "i").test(it.ex)) types.push("example");
    const type = pick(types, 1)[0];

    if (type === "en2ko" || type === "listen") {
      const wrongKOs = [];
      for (const cand of shuffle(others)) {
        if (cand.ko !== it.ko && !wrongKOs.includes(cand.ko)) wrongKOs.push(cand.ko);
        if (wrongKOs.length >= wrongCount) break;
      }
      const choices = shuffle([it.ko, ...wrongKOs]);
      const answerIdx = choices.indexOf(it.ko);

      if (type === "listen") {
        return {
          it,
          type,
          choices,
          answerIdx,
          autoSpeak: it.en,
          prompt: `
            <button class="listen-btn" data-act="en-quiz-say" aria-label="영어 발음 다시 듣기">🔊 다시 듣기</button>
            <p class="muted" style="margin-top:10px">잘 듣고 알맞은 뜻을 골라요!</p>`,
        };
      }
      const spk = shell.canSpeak
        ? `<button class="mini-speak inline" data-act="en-quiz-say" aria-label="발음 듣기">🔊 듣기</button>`
        : "";
      return {
        it,
        type,
        choices,
        answerIdx,
        prompt: `
          <div class="en-quiz-word ${enSizeClass(it.en)}">${esc(it.en)}</div>
          ${spk}
          <p class="muted" style="margin-top:8px">이 ${it.kind === "idiom" ? "숙어" : "단어"}의 뜻은 무엇일까요?</p>`,
      };
    }

    const wrongENs = [];
    for (const cand of shuffle(others)) {
      if (cand.en.toLowerCase() !== it.en.toLowerCase() && !wrongENs.includes(cand.en)) wrongENs.push(cand.en);
      if (wrongENs.length >= wrongCount) break;
    }
    const choices = shuffle([it.en, ...wrongENs]);
    const answerIdx = choices.indexOf(it.en);

    if (type === "example") {
      const masked = esc(it.ex).replace(new RegExp(escReg(esc(it.en)), "gi"), `<span class="en-blank">____</span>`);
      return {
        it,
        type,
        choices,
        answerIdx,
        prompt: `
          <p class="en-ex quiz-ex">${masked}</p>
          <p class="muted">힌트: <b>${esc(it.ko)}</b></p>`,
      };
    }

    return {
      it,
      type,
      choices,
      answerIdx,
      prompt: `
        <p>💡 <b>${esc(it.ko)}</b></p>
        <p class="muted">영어로 무엇일까요?</p>`,
    };
  }

  function startQuiz(kind) {
    const week = getActiveWeek();
    const all = getAllWords();
    let targets = [];
    if (kind === "week" && week) {
      targets = shuffle(week.words);
    } else if (kind === "weak") {
      targets = pick(all.filter((x) => state.weak[x.key]), 10);
    } else {
      targets = pick(all, 10);
    }
    if (targets.length < 1 || all.length < 2) return;

    const pool = all.length >= 3 ? all : (week ? week.words : all);
    quiz = {
      kind,
      weekId: week ? week.id : null,
      weekTitle: week ? week.title : "",
      list: targets.map((it) => makeQuestion(it, pool)),
      i: 0,
      score: 0,
      wrongs: [],
      answered: null,
      ended: false,
    };
    view = "today";
    mode = "quiz";
    render();
    autoSpeakCurrentQuiz();
  }

  function autoSpeakCurrentQuiz() {
    if (!quiz) return;
    const q = quiz.list[quiz.i];
    if (q && q.autoSpeak && shell.canSpeak) {
      setTimeout(() => {
        if (quiz && quiz.list[quiz.i] === q && quiz.answered === null) {
          shell.speak(q.autoSpeak, "en-US");
        }
      }, 220);
    }
  }

  function renderQuiz() {
    const q = quiz.list[quiz.i];
    if (!q) return renderQuizEnd();

    const pct = (quiz.i / quiz.list.length) * 100;
    const ans = quiz.answered;
    const isAnswered = ans !== null;
    const correct = isAnswered && ans === q.answerIdx;

    const choiceBtns = q.choices.map((c, idx) => {
      let cls = "";
      if (isAnswered) {
        if (idx === q.answerIdx) cls = "right";
        else if (idx === ans) cls = "wrong";
      }
      return `<button class="choice en-choice ${cls}" data-act="en-answer" data-idx="${idx}" ${isAnswered ? "disabled" : ""}>${esc(c)}</button>`;
    }).join("");

    const label = quiz.kind === "week"
      ? `🎯 ${esc(quiz.weekTitle)} 퀴즈`
      : quiz.kind === "weak"
        ? "🤔 헷갈리는 단어 퀴즈"
        : "🔁 영어 복습 퀴즈";

    shell.$app.innerHTML = `
      <div class="quiz-top">
        <span>${label}</span>
        <span>${quiz.i + 1} / ${quiz.list.length}</span>
      </div>
      <div class="quiz-bar"><i style="width:${pct}%"></i></div>
      <div class="panel question">${q.prompt}</div>
      <div class="choices">${choiceBtns}</div>
      <div class="feedback ${isAnswered ? (correct ? "ok" : "no") : ""}">
        ${isAnswered
          ? (correct
            ? `⭕ 딩동댕! <b>${esc(q.it.en)}</b> = ${esc(q.it.ko)} ⭐+1`
            : `❌ 아쉬워요! <b>${esc(q.it.en)}</b> = ${esc(q.it.ko)}`)
          : ""}
      </div>
      ${isAnswered && !correct ? `<button class="btn primary block" data-act="en-quiz-next">다음 문제 ▶</button>` : ""}
      <div class="row"><button class="btn small" data-act="en-quit-quiz">✕ 그만하기</button></div>`;
  }

  function answer(idx) {
    if (!quiz || quiz.answered !== null) return;
    const curQuiz = quiz;
    const q = curQuiz.list[curQuiz.i];
    curQuiz.answered = idx;
    if (idx === q.answerIdx) {
      curQuiz.score += 1;
      state.stars += 1;
      state.seen[q.it.key] = true;
      state.known[q.it.key] = true;
      delete state.weak[q.it.key];
      save();
      shell.updateHeader();
      shell.speak(q.it.en, "en-US");
      renderQuiz();
      setTimeout(() => {
        if (quiz === curQuiz && quiz.answered !== null) nextQuestion();
      }, 1200);
    } else {
      state.seen[q.it.key] = true;
      state.weak[q.it.key] = true;
      delete state.known[q.it.key];
      curQuiz.wrongs.push(q.it);
      save();
      shell.updateHeader();
      renderQuiz();
    }
  }

  function nextQuestion() {
    if (!quiz || quiz.answered === null) return;
    quiz.i += 1;
    quiz.answered = null;
    renderQuiz();
    autoSpeakCurrentQuiz();
  }

  function renderQuizEnd() {
    const { score, list, kind, weekId, weekTitle } = quiz;
    const passCount = Math.ceil(list.length * 0.7);
    const pass = score >= passCount;
    const pct = list.length ? Math.round((score / list.length) * 100) : 0;

    if (kind === "week" && weekId && !quiz.ended) {
      const wrongTerms = (quiz.wrongs || []).map((w) => w.en);
      recordDailyTest({ weekId, weekTitle, score, total: list.length, pass, wrongTerms });
      if (pass) {
        const prev = state.completed[weekId];
        state.completed[weekId] = {
          date: todayStr(),
          score,
          bestScore: prev ? Math.max(prev.bestScore ?? prev.score, score) : score,
          total: list.length,
        };
      }
      save();
      if (pass) {
        shell.confetti();
        shell.speak("Good job! 오늘 시험 통과! 도장 쾅!", "ko-KR");
      }
    }
    shell.updateHeader();
    const face = score === list.length ? "🥳" : pass ? "😄" : "💪";
    let msg;
    if (kind === "week") {
      msg = pass
        ? `<p><b>${longDateKo(todayStr())}</b> 시험 통과! 도장판에 <b>도장 쾅!</b> 🏅</p><p class="muted">점수(${score}/${list.length} · ${pct}%)가 도장판에 기록되었어요.</p>`
        : `<p><b>${longDateKo(todayStr())}</b> 점수(${score}/${list.length} · ${pct}%)가 기록되었어요.</p><p class="muted">${list.length}문제 중 ${passCount}개 이상 맞히면 오늘 도장을 받아요!</p>`;
    } else {
      msg = `<p>복습 최고! 별을 모았어요.</p>`;
    }
    const starsDisplay = list.length <= 10
      ? "⭐".repeat(score) + "☆".repeat(list.length - score)
      : `⭐ × ${score}`;
    const wrongBox = quiz.wrongs && quiz.wrongs.length
      ? `<div class="wrong-summary">
           <h4>❌ 틀린 단어 (${quiz.wrongs.length}개 · 복습 헷갈려요에 저장됨)</h4>
           <ul>${quiz.wrongs.map((w) => `<li><b>${esc(w.en)}</b> — ${esc(w.ko)}</li>`).join("")}</ul>
         </div>`
      : "";

    shell.$app.innerHTML = `
      <div class="panel">
        <div class="huge">${face}</div>
        <h2>${list.length}문제 중 ${score}개 정답! (${pct}%)</h2>
        <p>${starsDisplay}</p>
        ${msg}
        ${wrongBox}
      </div>
      ${kind === "week" && !pass
        ? `<div class="row"><button class="btn" data-act="en-back-cards">📖 카드 다시 보기</button><button class="btn primary" data-act="en-retry-quiz">🎯 다시 도전</button></div>`
        : `<button class="btn primary block" data-act="${kind === "week" ? "en-finish" : "en-go-review"}">좋아요! 👍</button>`}`;
    quiz.ended = true;
  }

  // ---------- 복습 ----------
  function renderReview() {
    const weeks = getWeeks();
    const all = getAllWords();
    const weakCount = all.filter((x) => state.weak[x.key]).length;
    const wordCount = all.filter((x) => x.kind === "word").length;
    const idiomCount = all.filter((x) => x.kind === "idiom").length;

    const filterFn = (x) => {
      if (reviewFilter === "weak") return !!state.weak[x.key];
      if (reviewFilter === "word") return x.kind === "word";
      if (reviewFilter === "idiom") return x.kind === "idiom";
      return true;
    };

    const groupsHTML = weeks.map((w) => {
      const filtered = w.words.filter(filterFn);
      if (!filtered.length) return "";
      return `
        <div class="day-group">
          <h3>${esc(w.title)} ${state.completed[w.id] ? "🏅" : "📖"}</h3>
          <div class="mini-grid">
            ${filtered.map((x) => `
              <button class="mini en-mini ${state.weak[x.key] ? "weak" : ""}" data-act="en-open-card" data-key="${esc(x.key)}">
                <div class="en-mini-top">
                  <span class="mini-tag ${x.kind}">${x.kind === "idiom" ? "숙어" : "단어"}</span>
                  ${state.known[x.key] ? `<span class="mini-ok">✓</span>` : ""}
                </div>
                <div class="en-mini-w">${esc(x.en)}</div>
              </button>`).join("")}
          </div>
        </div>`;
    }).filter(Boolean).join("");

    const canQuiz = all.length >= 2;
    shell.$app.innerHTML = `
      <div class="row" style="margin-top:0">
        <button class="btn primary" data-act="en-review-quiz" ${canQuiz ? "" : "disabled"}>🎲 섞어서 복습 퀴즈</button>
        ${weakCount > 0 && canQuiz ? `<button class="btn again" data-act="en-weak-quiz">🤔 헷갈려요 (${weakCount})</button>` : ""}
      </div>
      <div class="filter" style="margin-top:14px">
        <button class="chip ${reviewFilter === "all" ? "on" : ""}" data-act="en-filter" data-v="all">전체 ${all.length}</button>
        <button class="chip ${reviewFilter === "weak" ? "on" : ""}" data-act="en-filter" data-v="weak">🤔 헷갈려요 ${weakCount}</button>
        <button class="chip ${reviewFilter === "word" ? "on" : ""}" data-act="en-filter" data-v="word">🔤 단어 ${wordCount}</button>
        <button class="chip ${reviewFilter === "idiom" ? "on" : ""}" data-act="en-filter" data-v="idiom">💬 숙어 ${idiomCount}</button>
      </div>
      ${groupsHTML || `<div class="panel"><div class="huge">🙌</div><p>${all.length ? "해당하는 단어·숙어가 없어요!" : "등록된 영어 단어가 아직 없어요."}</p></div>`}`;
  }

  // ---------- 도장판 & 매일 시험 점수 기록 ----------
  function renderStamps() {
    const weeks = getWeeks();
    const active = getActiveWeek();
    const all = getAllWords();
    const knownCount = all.filter((x) => state.known[x.key]).length;
    const today = todayStr();
    const allDays = Object.values(state.dailyTests || {});
    const passedDays = allDays.filter((r) => isDayPassed(r)).length;
    const streak = getDailyStreak();

    // 최근 14일 매일 시험 도장판
    const recentDates = getRecentDates(14);
    const dailyCells = recentDates.map((d) => {
      const rec = state.dailyTests[d];
      const isToday = d === today;
      const dt = parseLocalDate(d);
      const md = `${dt.getMonth() + 1}/${dt.getDate()}`;
      const wd = WEEKDAYS[dt.getDay()];
      if (rec && isDayPassed(rec)) {
        const sc = rec.bestScore ?? rec.score;
        const tot = rec.bestTotal ?? rec.total;
        return `
          <div class="day-stamp done ${isToday ? "today" : ""}" title="${esc(rec.weekTitle)} ${sc}/${tot}">
            <span class="ds-date">${md}<em>${wd}</em></span>
            <b class="ds-mark">참!</b>
            <span class="ds-score">${sc}/${tot}</span>
          </div>`;
      }
      if (rec) {
        return `
          <div class="day-stamp tried ${isToday ? "today" : ""}" title="${esc(rec.weekTitle)} ${rec.score}/${rec.total}">
            <span class="ds-date">${md}<em>${wd}</em></span>
            <b class="ds-mark">💪</b>
            <span class="ds-score">${rec.score}/${rec.total}</span>
          </div>`;
      }
      return `
        <div class="day-stamp ${isToday ? "today" : ""}">
          <span class="ds-date">${md}<em>${wd}</em></span>
          <b class="ds-mark">${isToday ? "오늘" : "·"}</b>
          <span class="ds-score">&nbsp;</span>
        </div>`;
    }).join("");

    // 날짜별 시험 점수 기록 (최신순, 최대 30일)
    const historyList = allDays
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 30)
      .map((rec) => {
        const pct = rec.total ? Math.round((rec.score / rec.total) * 100) : 0;
        const tries = Array.isArray(rec.attempts) && rec.attempts.length > 1
          ? `<div class="sh-tries">${rec.attempts.map((a, idx) => `${idx + 1}차(${esc(a.weekTitle || "")}) ${a.score}/${a.total}`).join(" · ")}</div>`
          : "";
        const wrongNote = Array.isArray(rec.wrongs) && rec.wrongs.length
          ? `<div class="sh-wrongs">❌ 오답: ${esc(rec.wrongs.slice(0, 5).join(", "))}${rec.wrongs.length > 5 ? ` 외 ${rec.wrongs.length - 5}개` : ""}</div>`
          : "";
        return `
          <div class="score-row ${rec.pass ? "pass" : "fail"}">
            <div class="sh-left">
              <div class="sh-date">${longDateKo(rec.date)}</div>
              <div class="sh-week">${esc(rec.weekTitle || "영어 시험")}</div>
              ${wrongNote}
              ${tries}
            </div>
            <div class="sh-right">
              <div class="sh-score">${rec.score} / ${rec.total}<span>점</span></div>
              <div class="sh-badge ${rec.pass ? "pass" : "fail"}">${rec.pass ? `🏅 통과 ${pct}%` : `💪 ${pct}%`}</div>
            </div>
          </div>`;
      }).join("");

    const stampItems = weeks.map((w) => {
      const done = state.completed[w.id];
      const isNow = active && active.id === w.id;
      return `
        <button class="week-stamp ${done ? "done" : ""} ${isNow ? "now" : ""}" data-act="en-pick-week" data-id="${esc(w.id)}">
          <div class="ws-mark">${done ? "<b>참!</b>" : "📝"}</div>
          <div class="ws-title">${esc(w.title)}</div>
          <div class="ws-sub">${done ? `${done.score}/${done.total}점` : `${w.words.length}개`}</div>
        </button>`;
    }).join("");

    shell.$app.innerHTML = `
      <div class="panel">
        <h2>🏅 매일 영어 시험 도장판</h2>
        <p class="muted">같은 주차 단어도 매일 시험 보고 도장을 모아요!</p>
        ${streak > 0 ? `<div class="streak-pill">🔥 <b>${streak}일 연속</b> 시험 통과 중!</div>` : ""}
        <div class="day-stamp-grid">${dailyCells}</div>
        <div class="stat-row">
          <div class="stat"><b>${passedDays}</b><span>시험 도장(일)</span></div>
          <div class="stat"><b>${knownCount}</b><span>외운 단어</span></div>
          <div class="stat"><b>${state.stars}</b><span>모은 별</span></div>
        </div>
      </div>

      <div class="panel">
        <h2>📋 날짜별 시험 점수 기록</h2>
        ${historyList
          ? `<div class="score-history">${historyList}</div>`
          : `<p class="muted" style="margin:14px 0">아직 시험 기록이 없어요. 오늘의 영어 시험을 풀어보세요!</p>`}
      </div>

      <div class="panel">
        <h2>📚 주차별 단어장</h2>
        ${weeks.length
          ? `<div class="week-stamp-grid">${stampItems}</div>`
          : `<p class="muted" style="margin:14px 0">보호자 메뉴에서 이번 주 단어를 등록해 주세요.</p>`}
        <button class="parent-btn" data-act="en-open-parent">🔒 보호자 메뉴 (주간 단어 관리)</button>
      </div>`;
  }

  // ---------- 보호자 메뉴 (PIN 해제 후) ----------
  function resetParentView() {
    pView = "list";
    pEditId = null;
    pFormTitle = "";
    pFormText = "";
    pSheetInput = getConfiguredSheetUrl();
    pSheetEditInput = getConfiguredSheetEditUrl();
    pSheetCopied = false;
    pShareUrl = "";
    pShareTitle = "";
    pShareCopied = false;
    pNotice = "";
  }

  function renderParentMenu() {
    if (pView === "sheet") {
      const curUrl = getConfiguredSheetUrl();
      const hasLocal = !!(state.sheetUrl || "").trim();
      const hasBuiltin = typeof GOOGLE_SHEET_CSV_URL !== "undefined" && !!String(GOOGLE_SHEET_CSV_URL || "").trim();
      return `
        <h2>📊 구글 시트 자동 연동</h2>
        <div class="sheet-guide">
          <p><b>1.</b> 구글 시트에 <code>주차 | 영어 | 뜻 | 예문(선택)</code> 4칸으로 단어를 적어요.</p>
          <p><b>2.</b> 시트 메뉴 <b>파일 → 공유 → 웹에 게시 → 쉼표로 구분된 값(.csv)</b> 링크를 복사해요.</p>
          <p><b>3.</b> 아래에 붙여넣고 저장하면 시트를 수정할 때마다 앱이 자동으로 가져와요!</p>
        </div>
        <div class="en-form">
          <label class="field-label">구글 시트 링크 (CSV 게시 또는 공유 링크)
            <input id="enSheetUrl" class="field-input" type="url" placeholder="https://docs.google.com/spreadsheets/d/e/.../pub?output=csv" value="${esc(pSheetInput)}" />
          </label>
          <label class="field-label">단어 입력용 편집 링크 (선택 · 시트 바로 열기용)
            <input id="enSheetEditUrl" class="field-input" type="url" placeholder="https://docs.google.com/spreadsheets/d/.../edit" value="${esc(pSheetEditInput)}" />
          </label>
          <p class="sheet-status ${sheetStatusOk ? "ok" : "bad"}">
            ${sheetStatusMsg
              ? esc(sheetStatusMsg)
              : (curUrl ? `연결됨 · 마지막 동기화: ${esc(formatSyncTime(state.sheetSyncedAt))}` : "아직 연결된 구글 시트가 없어요.")}
          </p>
          ${pNotice ? `<p class="pin-msg bad">${esc(pNotice)}</p>` : ""}
          ${pSheetCopied ? `<p class="pin-msg ok">✅ english-data.js용 설정 코드를 복사했어요!</p>` : ""}
          <div class="menu-list">
            <button class="btn primary" data-act="en-p-sheet-save" ${sheetSyncing ? "disabled" : ""}>
              ${sheetSyncing ? "⏳ 불러오는 중..." : "💾 저장하고 지금 불러오기"}
            </button>
            ${curUrl ? `<button class="btn" data-act="en-p-sheet-copy-code">📋 모든 기기 자동 연결용 코드 복사</button>` : ""}
            ${hasLocal ? `<button class="btn again" data-act="en-p-sheet-clear">연결 해제${hasBuiltin ? " (기본 시트로 복원)" : ""}</button>` : ""}
            <button class="btn" data-act="en-p-back">목록으로</button>
          </div>
        </div>`;
    }

    if (pView === "form") {
      const parsed = parseWordLines(pFormText);
      const wCnt = parsed.filter((x) => x.kind === "word").length;
      const iCnt = parsed.filter((x) => x.kind === "idiom").length;
      return `
        <h2>${pEditId ? "✏️ 주간 단어 수정" : "➕ 새 주간 단어 추가"}</h2>
        <div class="en-form">
          <label class="field-label">주차 이름
            <input id="enWeekTitle" class="field-input" type="text" maxlength="60" placeholder="예: 12월 1주차" value="${esc(pFormTitle)}" />
          </label>
          <label class="field-label">단어·숙어 목록 (한 줄에 하나씩)
            <textarea id="enWeekText" class="field-textarea" rows="8" placeholder="apple / 사과 / I eat an apple.&#10;give up - 포기하다&#10;look for : ~을 찾다">${esc(pFormText)}</textarea>
          </label>
          <p class="parse-info" id="enParseInfo">
            ${parsed.length
              ? `✅ 인식된 항목 <b>${parsed.length}개</b> (단어 ${wCnt} · 숙어 ${iCnt})`
              : `💡 <code>영어 / 뜻 / 예문(선택)</code> 또는 <code>영어 - 뜻</code> 형식으로 붙여넣으세요.`}
          </p>
          ${pNotice ? `<p class="pin-msg bad">${esc(pNotice)}</p>` : ""}
          <div class="row">
            <button class="btn" data-act="en-p-back">취소</button>
            <button class="btn primary" data-act="en-p-save">💾 저장하기</button>
          </div>
        </div>`;
    }

    if (pView === "share") {
      return `
        <h2>🔗 아이 기기로 보내기</h2>
        <p class="muted"><b>${esc(pShareTitle)}</b> 단어장을 링크로 만들었어요.<br/>카톡 등으로 보내 아이 기기에서 열면 바로 저장돼요.</p>
        <textarea id="enShareOut" class="field-textarea share-url" rows="4" readonly>${esc(pShareUrl)}</textarea>
        ${pShareCopied ? `<p class="pin-msg ok">✅ 링크를 복사했어요!</p>` : `<p class="pin-msg">&nbsp;</p>`}
        <div class="menu-list">
          <button class="btn primary" data-act="en-p-copy">📋 공유 링크 복사하기</button>
          ${navigator.share ? `<button class="btn" data-act="en-p-webshare">📤 바로 공유하기</button>` : ""}
          <button class="btn" data-act="en-p-back">목록으로</button>
        </div>`;
    }

    if (pView === "import-manual") {
      return `
        <h2>📥 공유 링크 불러오기</h2>
        <p class="muted">다른 기기에서 복사한 공유 링크를 붙여넣어 주세요.</p>
        <textarea id="enImportInput" class="field-textarea" rows="4" placeholder="https://...#en-import=..."></textarea>
        ${pNotice ? `<p class="pin-msg bad">${esc(pNotice)}</p>` : `<p class="pin-msg">&nbsp;</p>`}
        <div class="row">
          <button class="btn" data-act="en-p-back">취소</button>
          <button class="btn primary" data-act="en-p-import-run">📥 불러오기</button>
        </div>`;
    }

    // 기본: 보호자 메뉴 (주간 단어 관리)
    const weeks = getWeeks();
    const curSheetUrl = getConfiguredSheetUrl();
    const curEditUrl = getConfiguredSheetEditUrl();
    const listHTML = weeks.map((w) => {
      const tag = w.source === "sheet"
        ? `<span class="src-tag sheet">📊 구글시트</span>`
        : w.source === "custom"
          ? `<span class="src-tag custom">직접 등록</span>`
          : `<span class="src-tag builtin">파일 기본</span>`;
      return `
        <div class="week-manage-item">
          <div class="wm-info">
            <div class="wm-title">${esc(w.title)} ${tag}</div>
            <div class="wm-sub">${w.words.length}개 항목</div>
          </div>
          <div class="wm-actions">
            ${w.source === "custom"
              ? `<button class="mini-btn" data-act="en-p-edit" data-id="${esc(w.id)}" title="수정">✏️</button>`
              : `<button class="mini-btn" data-act="en-p-clone" data-id="${esc(w.id)}" title="복사해서 수정">📋</button>`}
            <button class="mini-btn" data-act="en-p-share" data-id="${esc(w.id)}" title="링크 공유">🔗</button>
            ${w.source === "custom"
              ? `<button class="mini-btn danger" data-act="en-p-del" data-id="${esc(w.id)}" title="삭제">🗑</button>`
              : w.source === "builtin"
                ? `<button class="mini-btn" data-act="en-p-hide" data-id="${esc(w.id)}" title="목록에서 숨기기">🙈</button>`
                : ""}
          </div>
        </div>`;
    }).join("");

    return `
      <h2>👨‍👩‍👧 보호자 메뉴 (영어단어)</h2>
      <div class="menu-list">
        ${curEditUrl
          ? `<a class="btn primary" href="${esc(curEditUrl)}" target="_blank" rel="noopener noreferrer">📝 구글 시트 열어서 단어 입력하기 ↗</a>
             <p class="muted">시트에서 단어를 입력·수정한 뒤 아래 새로고침을 누르면 바로 반영돼요.</p>`
          : ""}
        ${curSheetUrl
          ? `<button class="btn ${curEditUrl ? "" : "primary"}" data-act="en-p-sheet-sync" ${sheetSyncing ? "disabled" : ""}>${sheetSyncing ? "⏳ 시트 불러오는 중..." : "🔄 구글 시트 지금 새로고침"}</button>`
          : ""}
        <button class="btn" data-act="en-p-sheet-open">
          📊 구글 시트 주소 설정 ${curSheetUrl ? `(${esc(formatSyncTime(state.sheetSyncedAt))})` : ""}
        </button>
        <button class="btn" data-act="en-p-new">➕ 앱에 직접 주간 단어 입력하기</button>
        <button class="btn" data-act="en-p-import-open">📥 공유 링크로 받아오기</button>
      </div>
      ${sheetStatusMsg ? `<p class="sheet-status ${sheetStatusOk ? "ok" : "bad"}" style="margin:6px 0">${esc(sheetStatusMsg)}</p>` : ""}
      <div class="week-manage-list">
        ${listHTML || `<p class="muted" style="text-align:center;margin:12px 0">등록된 주차가 없어요.</p>`}
      </div>
      ${state.hiddenBuiltins.length
        ? `<button class="btn small block" style="margin-top:8px" data-act="en-p-restore-builtin">👁 숨긴 기본 주차 다시 보이기 (${state.hiddenBuiltins.length})</button>`
        : ""}
      <div class="menu-list" style="margin-top:12px">
        <button class="btn again" data-act="en-p-reset-progress">🗑 영어 학습 기록만 초기화</button>
        <p class="muted">직접 등록한 단어장은 유지하고 도장·별·외움 표시만 지워요.</p>
      </div>
      <button class="btn block" data-act="parent-close">닫기</button>`;
  }

  function saveCustomWeek(title, words, editId) {
    const cleanTitle = title.trim() || defaultWeekTitle();
    const rawWords = words.map((w) => (w.ex ? [w.en, w.ko, w.ex, w.kind] : [w.en, w.ko, "", w.kind]));
    if (editId) {
      const idx = state.customWeeks.findIndex((w) => w.id === editId);
      if (idx !== -1) {
        state.customWeeks[idx] = { ...state.customWeeks[idx], title: cleanTitle, words: rawWords };
        state.activeWeekId = editId;
      }
    } else {
      const id = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      state.customWeeks.unshift({ id, title: cleanTitle, words: rawWords, createdAt: Date.now() });
      state.activeWeekId = id;
    }
    save();
  }

  async function handleParentAction(act, el) {
    switch (act) {
      case "en-p-sheet-open":
        pView = "sheet";
        pSheetInput = getConfiguredSheetUrl();
        pSheetEditInput = getConfiguredSheetEditUrl();
        pSheetCopied = false;
        pNotice = "";
        shell.renderParent();
        break;
      case "en-p-sheet-save": {
        const inp = document.getElementById("enSheetUrl");
        const editInp = document.getElementById("enSheetEditUrl");
        const raw = (inp ? inp.value : pSheetInput).trim();
        const rawEdit = (editInp ? editInp.value : pSheetEditInput).trim();
        pSheetInput = raw;
        pSheetEditInput = rawEdit;
        pNotice = "";
        pSheetCopied = false;
        if (!raw) {
          pNotice = "구글 시트 링크를 입력해 주세요.";
          shell.renderParent();
          return;
        }
        let normalized;
        try {
          normalized = normalizeSheetUrl(raw);
        } catch (err) {
          pNotice = err.message;
          shell.renderParent();
          return;
        }
        state.sheetUrl = normalized;
        state.sheetEditUrl = rawEdit;
        pSheetInput = normalized;
        save();
        shell.renderParent();
        const res = await syncGoogleSheet({ urlOverride: normalized, silent: false });
        if (!res.ok) pNotice = res.msg;
        shell.renderParent();
        break;
      }
      case "en-p-sheet-sync":
        shell.renderParent();
        await syncGoogleSheet({ silent: false });
        shell.renderParent();
        break;
      case "en-p-sheet-copy-code": {
        const url = getConfiguredSheetUrl();
        const snippet = `const GOOGLE_SHEET_CSV_URL = "${url}";`;
        try {
          await navigator.clipboard.writeText(snippet);
          pSheetCopied = true;
        } catch (e) {
          pNotice = "복사에 실패했어요. 주소창에서 직접 복사해 주세요.";
        }
        shell.renderParent();
        break;
      }
      case "en-p-sheet-clear":
        if (!confirm("이 기기의 구글 시트 연결을 해제할까요?")) return;
        state.sheetUrl = "";
        if (!(typeof GOOGLE_SHEET_CSV_URL !== "undefined" && String(GOOGLE_SHEET_CSV_URL || "").trim())) {
          state.sheetWeeks = [];
          state.sheetSyncedAt = 0;
        }
        save();
        sheetStatusMsg = "";
        pSheetInput = getConfiguredSheetUrl();
        shell.renderParent();
        render();
        break;
      case "en-p-new":
        pView = "form";
        pEditId = null;
        pFormTitle = defaultWeekTitle();
        pFormText = "";
        pNotice = "";
        shell.renderParent();
        break;
      case "en-p-edit": {
        const w = getWeeks().find((x) => x.id === el.dataset.id);
        if (!w) return;
        pView = "form";
        pEditId = w.id;
        pFormTitle = w.title;
        pFormText = formatWordsForEditor(w.words);
        pNotice = "";
        shell.renderParent();
        break;
      }
      case "en-p-clone": {
        const w = getWeeks().find((x) => x.id === el.dataset.id);
        if (!w) return;
        pView = "form";
        pEditId = null;
        pFormTitle = `${w.title} (수정)`;
        pFormText = formatWordsForEditor(w.words);
        pNotice = "";
        shell.renderParent();
        break;
      }
      case "en-p-save": {
        const titleEl = document.getElementById("enWeekTitle");
        const textEl = document.getElementById("enWeekText");
        pFormTitle = titleEl ? titleEl.value : pFormTitle;
        pFormText = textEl ? textEl.value : pFormText;
        const parsed = parseWordLines(pFormText);
        if (!parsed.length) {
          pNotice = "단어를 1개 이상 입력해 주세요. (예: apple / 사과)";
          shell.renderParent();
          return;
        }
        saveCustomWeek(pFormTitle, parsed, pEditId);
        resetParentView();
        shell.renderParent();
        mode = "cards";
        flipped = false;
        render();
        break;
      }
      case "en-p-del": {
        const w = getWeeks().find((x) => x.id === el.dataset.id);
        if (!w) return;
        if (!confirm(`"${w.title}" 단어장을 삭제할까요?`)) return;
        state.customWeeks = state.customWeeks.filter((x) => x.id !== w.id);
        delete state.completed[w.id];
        delete state.pos[w.id];
        if (state.activeWeekId === w.id) state.activeWeekId = null;
        save();
        shell.renderParent();
        render();
        break;
      }
      case "en-p-hide": {
        const id = el.dataset.id;
        if (!state.hiddenBuiltins.includes(id)) state.hiddenBuiltins.push(id);
        if (state.activeWeekId === id) state.activeWeekId = null;
        save();
        shell.renderParent();
        render();
        break;
      }
      case "en-p-restore-builtin":
        state.hiddenBuiltins = [];
        save();
        shell.renderParent();
        render();
        break;
      case "en-p-share": {
        const w = getWeeks().find((x) => x.id === el.dataset.id);
        if (!w) return;
        pShareTitle = w.title;
        pShareCopied = false;
        pShareUrl = await encodeWeekShareUrl(w);
        pView = "share";
        shell.renderParent();
        break;
      }
      case "en-p-copy": {
        const out = document.getElementById("enShareOut");
        try {
          await navigator.clipboard.writeText(pShareUrl);
          pShareCopied = true;
        } catch (e) {
          if (out) { out.select(); document.execCommand("copy"); pShareCopied = true; }
        }
        shell.renderParent();
        break;
      }
      case "en-p-webshare":
        if (navigator.share) {
          try {
            await navigator.share({ title: `${pShareTitle} 영어단어`, text: `${pShareTitle} 영어 단어장이에요!`, url: pShareUrl });
          } catch (e) { /* 사용자가 취소 */ }
        }
        break;
      case "en-p-import-open":
        pView = "import-manual";
        pNotice = "";
        shell.renderParent();
        break;
      case "en-p-import-run": {
        const inp = document.getElementById("enImportInput");
        try {
          const decoded = await decodeWeekShareCode(inp ? inp.value : "");
          saveCustomWeek(decoded.title, decoded.words, null);
          resetParentView();
          shell.closeModal();
          view = "today";
          mode = "cards";
          flipped = false;
          render();
          alert(`"${decoded.title}" (${decoded.words.length}개) 단어장을 추가했어요!`);
        } catch (err) {
          pNotice = err.message || "링크를 읽을 수 없어요.";
          shell.renderParent();
        }
        break;
      }
      case "en-p-reset-progress":
        if (confirm("영어 도장, 별, 시험 점수, 외움 기록을 모두 지울까요? (등록한 단어장은 유지돼요)")) {
          state.completed = {};
          state.dailyTests = {};
          state.seen = {};
          state.known = {};
          state.weak = {};
          state.stars = 0;
          state.pos = {};
          save();
          shell.closeModal();
          mode = "cards";
          flipped = false;
          render();
        }
        break;
      case "en-p-back":
        resetParentView();
        shell.renderParent();
        break;
    }
  }

  function handleModalInput(e) {
    if (e.target && e.target.id === "enWeekText") {
      pFormText = e.target.value;
      const info = document.getElementById("enParseInfo");
      if (info) {
        const parsed = parseWordLines(pFormText);
        const wCnt = parsed.filter((x) => x.kind === "word").length;
        const iCnt = parsed.filter((x) => x.kind === "idiom").length;
        info.innerHTML = parsed.length
          ? `✅ 인식된 항목 <b>${parsed.length}개</b> (단어 ${wCnt} · 숙어 ${iCnt})`
          : `💡 <code>영어 / 뜻 / 예문(선택)</code> 또는 <code>영어 - 뜻</code> 형식으로 붙여넣으세요.`;
      }
    } else if (e.target && e.target.id === "enWeekTitle") {
      pFormTitle = e.target.value;
    } else if (e.target && e.target.id === "enSheetUrl") {
      pSheetInput = e.target.value;
    } else if (e.target && e.target.id === "enSheetEditUrl") {
      pSheetEditInput = e.target.value;
    }
  }

  // ---------- URL 공유 가져오기 모달 ----------
  function openImportConfirm(decoded) {
    pendingImport = decoded;
    modalWord = null;
    const preview = decoded.words.slice(0, 6).map((w) =>
      `<span class="preview-chip">${esc(w.en)} <small>${esc(w.ko)}</small></span>`
    ).join("");
    const more = decoded.words.length > 6 ? `<span class="preview-chip muted">+${decoded.words.length - 6}개 더</span>` : "";

    shell.openCustomModal(`
      <div class="panel parent-box">
        <div class="huge">📩</div>
        <h2>새 영어 단어장이 도착했어요!</h2>
        <p><b>${esc(decoded.title)}</b> (${decoded.words.length}개)</p>
        <div class="preview-chips">${preview}${more}</div>
        <div class="row" style="margin-top:18px">
          <button class="btn" data-act="en-import-cancel">취소</button>
          <button class="btn primary" data-act="en-import-accept">📥 이 기기에 저장</button>
        </div>
      </div>`);
  }

  async function checkImportHash() {
    if (!location.hash || !location.hash.startsWith("#en-import=")) return false;
    const rawHash = location.hash;
    try {
      history.replaceState(null, "", location.pathname + location.search);
    } catch (e) { /* 무시 */ }
    try {
      const decoded = await decodeWeekShareCode(rawHash);
      shell.switchSubject("english");
      openImportConfirm(decoded);
      return true;
    } catch (err) {
      alert("공유된 영어 단어장 링크를 읽지 못했어요.");
      return false;
    }
  }

  // ---------- 단어 상세 모달 ----------
  function openWordModal(key) {
    const it = findWordByKey(key);
    if (!it) return;
    pendingImport = null;
    modalWord = it;
    modalFlipped = true;
    renderWordModal();
    shell.showModal();
  }

  function renderWordModal() {
    if (!modalWord) return;
    shell.$modalBody.innerHTML = cardHTML(modalWord, { isFlipped: modalFlipped, showActions: true });
  }

  // ---------- 이벤트 ----------
  function handleAppClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const act = el.dataset.act;
    const week = getActiveWeek();
    const items = week ? week.words : [];
    const pos = week ? Math.min(state.pos[week.id] || 0, Math.max(0, items.length - 1)) : 0;
    const cur = items[pos];

    switch (act) {
      case "en-say": {
        e.stopPropagation();
        const w = findWordByKey(el.dataset.key);
        if (w) shell.speak(w.en, "en-US");
        break;
      }
      case "en-say-ex": {
        e.stopPropagation();
        const w = findWordByKey(el.dataset.key);
        if (w && w.ex) shell.speak(w.ex, "en-US");
        break;
      }
      case "en-flip": {
        if (!cur) return;
        flipped = !flipped;
        if (flipped) {
          state.seen[cur.key] = true;
          save();
        }
        // 기존 카드 DOM에 클래스를 토글해 3D 뒤집기 애니메이션이 부드럽게 동작하도록 처리
        const cardEl = shell.$app.querySelector(".card");
        const ctrlEl = document.getElementById("enCardControls");
        if (cardEl && ctrlEl) {
          cardEl.classList.toggle("flipped", flipped);
          ctrlEl.innerHTML = renderCardControls(pos, items.length);
          const dot = shell.$app.querySelector(`.dot[data-i="${pos}"]`);
          if (dot && flipped && !state.known[cur.key]) dot.classList.add("seen");
        } else {
          renderToday();
        }
        break;
      }
      case "en-prev": moveCard(-1); break;
      case "en-next": moveCard(1); break;
      case "en-goto":
        if (!week) return;
        state.pos[week.id] = +el.dataset.i;
        flipped = false;
        save();
        render();
        break;
      case "en-know":
        if (!cur) return;
        state.seen[cur.key] = true;
        state.known[cur.key] = true;
        delete state.weak[cur.key];
        save();
        if (pos < items.length - 1) moveCard(1);
        else { flipped = false; render(); }
        break;
      case "en-weak":
        if (!cur) return;
        state.seen[cur.key] = true;
        state.weak[cur.key] = true;
        delete state.known[cur.key];
        save();
        if (pos < items.length - 1) moveCard(1);
        else { flipped = false; render(); }
        break;
      case "en-start-quiz": startQuiz("week"); break;
      case "en-retry-quiz": startQuiz("week"); break;
      case "en-review-quiz": startQuiz("review"); break;
      case "en-weak-quiz": startQuiz("weak"); break;
      case "en-quiz-say":
        if (quiz && quiz.list[quiz.i]) shell.speak(quiz.list[quiz.i].it.en, "en-US");
        break;
      case "en-answer": answer(+el.dataset.idx); break;
      case "en-quiz-next": nextQuestion(); break;
      case "en-quit-quiz":
        if (quiz && quiz.kind !== "week") view = "review";
        mode = "cards"; quiz = null; flipped = false; render();
        break;
      case "en-back-cards":
        if (week) state.pos[week.id] = 0;
        mode = "cards"; quiz = null; flipped = false; render();
        break;
      case "en-finish":
        mode = "cards"; quiz = null; flipped = false; render();
        break;
      case "en-go-review":
        mode = "cards"; quiz = null; view = "review"; render();
        break;
      case "en-filter":
        reviewFilter = el.dataset.v;
        render();
        break;
      case "en-open-card":
        openWordModal(el.dataset.key);
        break;
      case "en-pick-week":
        state.activeWeekId = el.dataset.id;
        save();
        view = "today";
        mode = "cards";
        flipped = false;
        render();
        break;
      case "en-open-parent":
        resetParentView();
        shell.openParent();
        break;
      case "en-sync-sheet":
        syncGoogleSheet({ silent: false });
        break;
    }
  }

  function handleAppChange(e) {
    const sel = e.target.closest("[data-act='en-week-select']");
    if (!sel) return;
    state.activeWeekId = sel.value;
    flipped = false;
    save();
    render();
  }

  function handleModalClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const act = el.dataset.act;

    if (pendingImport) {
      if (act === "en-import-accept") {
        saveCustomWeek(pendingImport.title, pendingImport.words, null);
        pendingImport = null;
        shell.closeModal();
        view = "today";
        mode = "cards";
        flipped = false;
        render();
      } else if (act === "en-import-cancel") {
        pendingImport = null;
        shell.closeModal();
      }
      return;
    }

    if (!modalWord) return;
    if (act === "en-say") {
      e.stopPropagation();
      shell.speak(modalWord.en, "en-US");
    } else if (act === "en-say-ex") {
      e.stopPropagation();
      if (modalWord.ex) shell.speak(modalWord.ex, "en-US");
    } else if (act === "en-flip") {
      modalFlipped = !modalFlipped;
      const cardEl = shell.$modalBody.querySelector(".card");
      if (cardEl) cardEl.classList.toggle("flipped", modalFlipped);
      else renderWordModal();
    } else if (act === "en-modal-weak") {
      e.stopPropagation();
      if (state.weak[modalWord.key]) delete state.weak[modalWord.key];
      else { state.weak[modalWord.key] = true; delete state.known[modalWord.key]; }
      save();
      renderWordModal();
      render();
    } else if (act === "en-modal-know") {
      e.stopPropagation();
      if (state.known[modalWord.key]) delete state.known[modalWord.key];
      else { state.known[modalWord.key] = true; delete state.weak[modalWord.key]; }
      save();
      renderWordModal();
      render();
    }
  }

  // ---------- 쉘 인터페이스 ----------
  function render() {
    shell.updateHeader();
    shell.setActiveTab(view);
    if (view === "today") renderToday();
    else if (view === "review") renderReview();
    else renderStamps();
  }

  function getHeaderInfo() {
    const week = getActiveWeek();
    const todayRec = state.dailyTests[todayStr()];
    const weekAttempts = week && todayRec && Array.isArray(todayRec.attempts)
      ? todayRec.attempts.filter((a) => a.weekId === week.id)
      : [];
    const latest = weekAttempts.length ? weekAttempts[weekAttempts.length - 1] : null;
    const todayText = latest
      ? (latest.pass ? `오늘 ${latest.score}/${latest.total}점 🏅` : `오늘 ${latest.score}/${latest.total}점`)
      : "오늘 시험 전";
    return {
      icon: "🔤",
      title: "주간 영어단어",
      subtitle: week ? `${week.title} (${week.words.length}개) · ${todayText}` : "등록된 주차 없음",
      stars: state.stars,
      firstTabLabel: "이번 주 공부",
    };
  }

  window.EnglishApp = {
    init(s) { shell = s; },
    render,
    getHeaderInfo,
    getView: () => view,
    setView(v) {
      if (mode === "quiz") { mode = "cards"; quiz = null; }
      view = v;
      flipped = false;
    },
    isInActiveQuiz: () => mode === "quiz" && quiz && !quiz.ended,
    clearModalState() {
      modalWord = null;
      pendingImport = null;
      resetParentView();
    },
    handleAppClick,
    handleAppChange,
    handleModalClick,
    handleModalInput,
    renderParentMenu,
    handleParentAction,
    checkImportHash,
    syncIfStale,
    // 테스트용 내보내기
    _parseWordLines: parseWordLines,
    _encodeWeekShareUrl: encodeWeekShareUrl,
    _decodeWeekShareCode: decodeWeekShareCode,
    _normalizeSheetUrl: normalizeSheetUrl,
    _parseSheetCSV: parseSheetCSV,
  };
})();
