(() => {
  "use strict";

  const STORE_KEY = "saja-reading-v1";
  let shell = null;

  // ---------- Apps Script 복사 제공용 코드 ----------
  const APPS_SCRIPT_CODE = `const HEADERS = ["날짜", "주차", "책 제목", "내용", "소감", "별점", "기록ID"];

function getTargetSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("시트1") || ss.getSheets()[0];
  if (sheet.getLastRow() === 0) sheet.appendRow(HEADERS);
  return sheet;
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  try {
    const sheet = getTargetSheet_();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) return jsonOut_({ ok: true, rows: [] });
    const tz = Session.getScriptTimeZone() || "Asia/Seoul";
    const values = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
    const rows = [];
    for (let i = 0; i < values.length; i++) {
      const r = values[i];
      const title = String(r[2] || "").trim();
      if (!title) continue;
      const dateStr = r[0] instanceof Date
        ? Utilities.formatDate(r[0], tz, "yyyy-MM-dd")
        : String(r[0] || "").trim();
      rows.push({
        date: dateStr,
        week: String(r[1] || "").trim(),
        title: title,
        summary: String(r[3] || "").trim(),
        thought: String(r[4] || "").trim(),
        rating: Number(r[5]) || 5,
        id: String(r[6] || "").trim() || ("row-" + (i + 2)),
      });
    }
    return jsonOut_({ ok: true, rows: rows });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    const sheet = getTargetSheet_();
    if (body.action === "delete" && body.id) {
      const lastRow = sheet.getLastRow();
      if (lastRow > 1) {
        const ids = sheet.getRange(2, 7, lastRow - 1, 1).getValues();
        for (let i = ids.length - 1; i >= 0; i--) {
          if (String(ids[i][0] || "").trim() === String(body.id).trim()) {
            sheet.deleteRow(i + 2);
            return jsonOut_({ ok: true, deleted: true });
          }
        }
      }
      return jsonOut_({ ok: true, deleted: false });
    }
    const title = String(body.title || "").trim();
    if (!title) return jsonOut_({ ok: false, error: "책 제목이 비어 있어요." });
    const id = String(body.id || ("bk-" + Date.now())).trim();
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const ids = sheet.getRange(2, 7, lastRow - 1, 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || "").trim() === id) {
          return jsonOut_({ ok: true, duplicate: true, id: id });
        }
      }
    }
    sheet.appendRow([
      String(body.date || "").trim(),
      String(body.week || "").trim(),
      title,
      String(body.summary || "").trim(),
      String(body.thought || "").trim(),
      Number(body.rating) || 5,
      id,
    ]);
    return jsonOut_({ ok: true, id: id });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}`;

  // ---------- 유틸 ----------
  const esc = (s) => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

  const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

  const dateStrOf = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayStr = () => dateStrOf(new Date());

  function parseLocalDate(str) {
    const m = String(str || "").match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return new Date();
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }

  function formatDateKo(str) {
    const d = parseLocalDate(str);
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
  }

  // 월요일~일요일 기준 주 시작일 (금주 판별용)
  function weekStartStr(dateStr) {
    const d = parseLocalDate(dateStr);
    const day = d.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMon);
    return dateStrOf(mon);
  }

  function weekLabelOf(dateStr) {
    const d = parseLocalDate(dateStr);
    const firstDay = new Date(d.getFullYear(), d.getMonth(), 1).getDay();
    const w = Math.ceil((d.getDate() + firstDay) / 7);
    return `${d.getMonth() + 1}월 ${w}주차`;
  }

  function formatSyncTime(ts) {
    if (!ts) return "동기화 전";
    const diff = Math.floor((Date.now() - ts) / 1000);
    if (diff < 60) return "방금 전";
    if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  // ---------- 저장 ----------
  const defaultGoal = () => (typeof DEFAULT_WEEKLY_BOOK_GOAL !== "undefined" ? DEFAULT_WEEKLY_BOOK_GOAL : 5);
  const fresh = () => ({
    books: [],
    scriptUrl: "",
    editUrl: "",
    weeklyGoal: defaultGoal(),
    stars: 0,
    lastSyncedAt: 0,
  });

  let state = load();

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && typeof s === "object") {
        const merged = Object.assign(fresh(), s);
        if (!Array.isArray(merged.books)) merged.books = [];
        if (typeof merged.scriptUrl !== "string") merged.scriptUrl = "";
        if (typeof merged.editUrl !== "string") merged.editUrl = "";
        if (!merged.weeklyGoal || merged.weeklyGoal < 1) merged.weeklyGoal = defaultGoal();
        return merged;
      }
    } catch (e) { /* 무시 */ }
    return fresh();
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 무시 */ }
  }

  function getScriptUrl() {
    const local = (state.scriptUrl || "").trim();
    if (local) return local;
    return typeof BOOK_SHEET_SCRIPT_URL !== "undefined" ? String(BOOK_SHEET_SCRIPT_URL || "").trim() : "";
  }

  function getEditUrl() {
    const local = (state.editUrl || "").trim();
    if (local) return local;
    return typeof BOOK_SHEET_EDIT_URL !== "undefined" ? String(BOOK_SHEET_EDIT_URL || "").trim() : "";
  }

  // ---------- 구글 시트 (Apps Script) 자동 저장 / 불러오기 ----------
  let syncing = false;
  let syncMsg = "";
  let syncOk = true;

  async function postToSheet(payload, urlOverride) {
    const url = (urlOverride || getScriptUrl()).trim();
    if (!url) return { ok: false, unconfigured: true };
    // text/plain 사용 → CORS preflight 없이 Apps Script doPost로 안정 전송
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`시트 전송 오류 (${res.status})`);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* 무시 */ }
    if (json && json.ok === false) throw new Error(json.error || "시트 저장 실패");
    return { ok: true, data: json };
  }

  async function syncWithSheet({ urlOverride, silent = false } = {}) {
    const url = (urlOverride !== undefined ? urlOverride : getScriptUrl()).trim();
    if (!url) return { ok: false, msg: "Apps Script 웹 앱 주소가 연결되지 않았어요." };
    if (syncing) return { ok: false, msg: "이미 동기화 중이에요." };

    syncing = true;
    if (!silent) {
      syncOk = true;
      syncMsg = "구글 시트와 동기화하는 중...";
      renderIfActive();
    }

    try {
      // 1) 아직 시트에 안 올라간 기기 기록이 있으면 먼저 전송
      const unsynced = state.books.filter((b) => !b.synced);
      for (const b of unsynced) {
        await postToSheet({
          action: "add",
          id: b.id,
          date: b.date,
          week: b.week || weekLabelOf(b.date),
          title: b.title,
          summary: b.summary,
          thought: b.thought,
          rating: b.rating,
        }, url);
        b.synced = true;
      }

      // 2) 시트 전체 목록 불러오기
      const listUrl = new URL(url);
      listUrl.searchParams.set("action", "list");
      listUrl.searchParams.set("_t", String(Date.now()));
      const res = await fetch(listUrl.toString(), { cache: "no-store" });
      if (!res.ok) throw new Error(`시트 불러오기 오류 (${res.status})`);
      const text = await res.text();
      if (/^\s*<!doctype html|^\s*<html/i.test(text)) {
        throw new Error("Apps Script 웹 앱이 '모든 사용자' 공개로 배포되어 있는지 확인해 주세요.");
      }
      const json = JSON.parse(text);
      if (!json || !json.ok || !Array.isArray(json.rows)) {
        throw new Error((json && json.error) || "시트 응답 형식이 올바르지 않아요.");
      }

      const remoteBooks = json.rows.map((r) => ({
        id: String(r.id || `r-${Math.random().toString(36).slice(2, 8)}`),
        date: String(r.date || todayStr()).trim(),
        week: String(r.week || weekLabelOf(r.date || todayStr())).trim(),
        title: String(r.title || "").trim(),
        summary: String(r.summary || "").trim(),
        thought: String(r.thought || "").trim(),
        rating: Math.max(1, Math.min(5, Number(r.rating) || 5)),
        synced: true,
      })).filter((b) => b.title);

      // 최신순 정렬
      remoteBooks.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      state.books = remoteBooks;
      state.lastSyncedAt = Date.now();
      save();

      syncOk = true;
      syncMsg = `✅ 구글 시트(geonu_book) 동기화 완료! (전체 ${remoteBooks.length}권)`;
      return { ok: true, count: remoteBooks.length, msg: syncMsg };
    } catch (err) {
      syncOk = false;
      syncMsg = err.message || "구글 시트 연결에 실패했어요.";
      return { ok: false, msg: syncMsg };
    } finally {
      syncing = false;
      renderIfActive();
    }
  }

  function renderIfActive() {
    if (shell && shell.getSubject && shell.getSubject() === "reading") render();
  }

  function syncIfStale(force = false) {
    if (!getScriptUrl()) return;
    const age = Date.now() - (state.lastSyncedAt || 0);
    if (!force && state.books.length && age < 2 * 60 * 1000) return;
    syncWithSheet({ silent: true });
  }

  // ---------- 화면 상태 ----------
  let view = "today"; // today(책 기록) | review(읽은 책) | stamps(독서 현황)
  let listFilter = "all"; // all | week | top
  let formDate = todayStr();
  let formTitle = "";
  let formSummary = "";
  let formThought = "";
  let formRating = 5;
  let formNotice = "";
  let formNoticeOk = true;
  let savingBook = false;
  let modalBook = null;

  // 보호자 메뉴 내부 상태
  let pView = "main"; // main | setup
  let pScriptInput = "";
  let pEditInput = "";
  let pGoalInput = defaultGoal();
  let pCopied = false;
  let pNotice = "";

  // ---------- 데이터 헬퍼 ----------
  function getThisWeekBooks() {
    const curStart = weekStartStr(todayStr());
    return state.books.filter((b) => weekStartStr(b.date) === curStart);
  }

  function getBooksByWeek() {
    const groups = new Map();
    const sorted = state.books.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    for (const b of sorted) {
      const wkKey = weekStartStr(b.date);
      const label = b.week || weekLabelOf(b.date);
      if (!groups.has(wkKey)) groups.set(wkKey, { key: wkKey, label, books: [] });
      groups.get(wkKey).books.push(b);
    }
    return Array.from(groups.values()).sort((a, b) => (a.key < b.key ? 1 : -1));
  }

  // ---------- 탭 1: 금주의 독서 현황 & 책 기록 ----------
  function renderToday() {
    const today = todayStr();
    const curWeekLabel = weekLabelOf(today);
    const thisWeek = getThisWeekBooks();
    const goal = state.weeklyGoal || 5;
    const reached = thisWeek.length >= goal;
    const hasScript = !!getScriptUrl();

    const bookIcons = Array.from({ length: Math.max(goal, thisWeek.length) }, (_, i) =>
      `<span class="bk-slot ${i < thisWeek.length ? "filled" : ""}">${i < thisWeek.length ? "📘" : "⬜"}</span>`
    ).join("");

    const ratingBtns = [1, 2, 3, 4, 5].map((n) =>
      `<button type="button" class="star-pick ${n <= formRating ? "on" : ""}" data-act="bk-rate" data-v="${n}" aria-label="${n}점">${n <= formRating ? "⭐" : "☆"}</button>`
    ).join("");

    const thisWeekCards = thisWeek.map((b) => `
      <button class="book-card" data-act="bk-open" data-id="${esc(b.id)}">
        <div class="bc-head">
          <div class="bc-title">📘 ${esc(b.title)}</div>
          <span class="bc-sync ${b.synced ? "ok" : "local"}">${b.synced ? "☁️ 시트" : "📱 기기"}</span>
        </div>
        <div class="bc-meta">${formatDateKo(b.date)} · ${"⭐".repeat(b.rating)}</div>
        ${b.thought ? `<p class="bc-snip">💬 ${esc(b.thought)}</p>` : (b.summary ? `<p class="bc-snip">📖 ${esc(b.summary)}</p>` : "")}
      </button>`).join("");

    shell.$app.innerHTML = `
      <div class="week-bar">
        <div class="reading-week-pill">📅 금주의 독서 · <b>${esc(curWeekLabel)}</b></div>
        ${hasScript ? `<button class="btn small sync-btn ${syncing ? "spinning" : ""}" data-act="bk-sync" title="구글 시트 동기화" ${syncing ? "disabled" : ""}>🔄</button>` : ""}
        <button class="btn small manage-btn" data-act="bk-open-parent" title="보호자 메뉴">🔒 보호자</button>
      </div>

      <div class="panel reading-hero">
        <div class="bk-slots">${bookIcons}</div>
        <p class="reading-goal-txt">
          ${reached
            ? `🎉 대단해요! 이번 주 목표 <b>${goal}권</b>을 달성했어요! (총 <b>${thisWeek.length}권</b>)`
            : `이번 주 <b>${thisWeek.length}권</b> / 목표 <b>${goal}권</b> 읽었어요!`}
        </p>
        ${!hasScript ? `<p class="muted" style="font-size:13px;margin-top:4px">💡 구글 시트 자동 저장은 <b>🔒 보호자 메뉴</b>에서 1회 연결해 주세요.</p>` : ""}
      </div>

      <div class="panel book-form-panel">
        <h2>✍️ 읽은 책 기록하기</h2>
        <div class="en-form">
          <label class="field-label">📅 읽은 날짜
            <input id="bkDate" class="field-input" type="date" value="${esc(formDate)}" />
          </label>
          <label class="field-label">📘 책 제목 *
            <input id="bkTitle" class="field-input" type="text" maxlength="100" placeholder="예: 마당을 나온 암탉" value="${esc(formTitle)}" />
          </label>
          <label class="field-label">📖 책 내용
            <textarea id="bkSummary" class="field-textarea bk-ta" rows="3" placeholder="어떤 이야기였나요? 기억에 남는 내용을 적어 보세요.">${esc(formSummary)}</textarea>
          </label>
          <label class="field-label">💬 나의 소감
            <textarea id="bkThought" class="field-textarea bk-ta" rows="3" placeholder="책을 읽고 어떤 생각이 들었나요?">${esc(formThought)}</textarea>
          </label>
          <div class="field-label">⭐ 재미 별점
            <div class="star-picker">${ratingBtns}</div>
          </div>
          ${formNotice ? `<p class="sheet-status ${formNoticeOk ? "ok" : "bad"}">${esc(formNotice)}</p>` : ""}
          <button type="button" class="btn primary block" data-act="bk-save" ${savingBook ? "disabled" : ""}>
            ${savingBook ? "⏳ 구글 시트에 저장하는 중..." : "📝 독서 기록 저장하기!"}
          </button>
        </div>
      </div>

      <div class="day-group">
        <h3>📚 이번 주에 읽은 책 (${thisWeek.length}권)</h3>
        ${thisWeek.length
          ? `<div class="book-list">${thisWeekCards}</div>`
          : `<div class="panel"><p class="muted" style="margin:6px 0">이번 주 첫 번째 책을 기록해 보세요! 📘</p></div>`}
      </div>`;
  }

  // ---------- 탭 2: 읽은 책 전체 목록 ----------
  function renderReview() {
    const all = state.books;
    const thisWeekStart = weekStartStr(todayStr());
    const thisWeekCount = all.filter((b) => weekStartStr(b.date) === thisWeekStart).length;
    const topCount = all.filter((b) => b.rating >= 5).length;

    const filtered = all.filter((b) => {
      if (listFilter === "week") return weekStartStr(b.date) === thisWeekStart;
      if (listFilter === "top") return b.rating >= 5;
      return true;
    });

    const groups = new Map();
    const sorted = filtered.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    for (const b of sorted) {
      const wkKey = weekStartStr(b.date);
      const label = b.week || weekLabelOf(b.date);
      if (!groups.has(wkKey)) groups.set(wkKey, { key: wkKey, label, books: [] });
      groups.get(wkKey).books.push(b);
    }

    const groupsHTML = Array.from(groups.values())
      .sort((a, b) => (a.key < b.key ? 1 : -1))
      .map((g) => `
        <div class="day-group">
          <h3>${esc(g.label)} (${g.books.length}권) ${g.books.length >= (state.weeklyGoal || 5) ? "🏅" : "📖"}</h3>
          <div class="book-list">
            ${g.books.map((b) => `
              <button class="book-card" data-act="bk-open" data-id="${esc(b.id)}">
                <div class="bc-head">
                  <div class="bc-title">📘 ${esc(b.title)}</div>
                  <span class="bc-sync ${b.synced ? "ok" : "local"}">${b.synced ? "☁️ 시트" : "📱 기기"}</span>
                </div>
                <div class="bc-meta">${formatDateKo(b.date)} · ${"⭐".repeat(b.rating)}</div>
                ${b.summary ? `<p class="bc-snip">📖 ${esc(b.summary)}</p>` : ""}
                ${b.thought ? `<p class="bc-snip">💬 ${esc(b.thought)}</p>` : ""}
              </button>`).join("")}
          </div>
        </div>`).join("");

    shell.$app.innerHTML = `
      <div class="filter">
        <button class="chip ${listFilter === "all" ? "on" : ""}" data-act="bk-filter" data-v="all">전체 ${all.length}권</button>
        <button class="chip ${listFilter === "week" ? "on" : ""}" data-act="bk-filter" data-v="week">📅 이번 주 ${thisWeekCount}권</button>
        <button class="chip ${listFilter === "top" ? "on" : ""}" data-act="bk-filter" data-v="top">⭐ 5점 책 ${topCount}권</button>
      </div>
      ${groupsHTML || `<div class="panel"><div class="huge">📚</div><p>아직 기록된 책이 없어요.</p></div>`}`;
  }

  // ---------- 탭 3: 독서 현황 & 주간 도장판 ----------
  function renderStamps() {
    const weeks = getBooksByWeek();
    const curWeekStart = weekStartStr(todayStr());
    const thisWeekCount = getThisWeekBooks().length;
    const goal = state.weeklyGoal || 5;
    const achievedWeeks = weeks.filter((w) => w.books.length >= goal).length;

    const stampItems = weeks.map((w) => {
      const done = w.books.length >= goal;
      const isNow = w.key === curWeekStart;
      return `
        <div class="week-stamp ${done ? "done" : ""} ${isNow ? "now" : ""}">
          <div class="ws-mark">${done ? "<b>참!</b>" : "📘"}</div>
          <div class="ws-title">${esc(w.label)}</div>
          <div class="ws-sub">${w.books.length} / ${goal}권</div>
        </div>`;
    }).join("");

    shell.$app.innerHTML = `
      <div class="panel">
        <h2>🏅 주간 독서 현황판</h2>
        <p class="muted">매주 목표(${goal}권)를 채우면 독서 도장을 받아요!</p>
        ${weeks.length
          ? `<div class="week-stamp-grid">${stampItems}</div>`
          : `<p class="muted" style="margin:18px 0">아직 독서 기록이 없어요. 첫 책을 기록해 보세요!</p>`}
        <div class="stat-row">
          <div class="stat"><b>${thisWeekCount}</b><span>이번 주(권)</span></div>
          <div class="stat"><b>${state.books.length}</b><span>전체 읽은 책</span></div>
          <div class="stat"><b>${achievedWeeks}</b><span>목표 달성 주</span></div>
        </div>
        <button class="parent-btn" data-act="bk-open-parent">🔒 보호자 메뉴 (구글 시트 연동)</button>
      </div>`;
  }

  // ---------- 책 상세 모달 ----------
  function openBookModal(id) {
    const b = state.books.find((x) => x.id === id);
    if (!b) return;
    modalBook = b;
    const spk = shell.canSpeak
      ? `<button class="mini-speak" data-act="bk-say">🔊 읽어 주기</button>`
      : "";
    shell.openCustomModal(`
      <div class="panel parent-box book-detail">
        <div class="bd-head">
          <h2>📘 ${esc(b.title)}</h2>
          ${spk}
        </div>
        <p class="muted">${formatDateKo(b.date)} · ${esc(b.week || weekLabelOf(b.date))} · ${"⭐".repeat(b.rating)}</p>
        <div class="box lit" style="text-align:left;margin-top:12px">
          <h4>📖 책 내용</h4>
          <p>${b.summary ? esc(b.summary).replace(/\n/g, "<br/>") : "<span class='muted'>적어 둔 내용이 없어요.</span>"}</p>
        </div>
        <div class="box mean" style="text-align:left;margin-top:10px;font-size:18px">
          <h4>💬 나의 소감</h4>
          <p>${b.thought ? esc(b.thought).replace(/\n/g, "<br/>") : "<span class='muted'>적어 둔 소감이 없어요.</span>"}</p>
        </div>
        <p class="muted" style="margin-top:10px;font-size:13px">
          ${b.synced ? "☁️ 구글 시트(geonu_book)에 저장된 기록이에요." : "📱 이 기기에 저장된 기록이에요."}
        </p>
        <div class="row">
          <button class="btn again" data-act="bk-del">🗑 삭제</button>
          <button class="btn primary" data-act="bk-modal-close">닫기</button>
        </div>
      </div>`);
  }

  // ---------- 보호자 메뉴 (PIN 해제 후) ----------
  function resetParentView() {
    pView = "main";
    pScriptInput = getScriptUrl();
    pEditInput = getEditUrl();
    pGoalInput = state.weeklyGoal || defaultGoal();
    pCopied = false;
    pNotice = "";
  }

  function renderParentMenu() {
    const curScript = getScriptUrl();
    const curEdit = getEditUrl();

    if (pView === "setup") {
      const goalOpts = [1, 2, 3, 5, 7, 10].map((g) =>
        `<button type="button" class="chip ${pGoalInput === g ? "on" : ""}" data-act="bk-p-goal" data-v="${g}">${g}권</button>`
      ).join("");

      return `
        <h2>⚙️ 구글 시트 자동 저장 설정</h2>
        <div class="sheet-guide">
          <p><b>1.</b> 아래 <b>코드 복사</b>를 누른 뒤 <b>geonu_book 시트 → 확장 프로그램 → Apps Script</b>를 열어요.</p>
          <p><b>2.</b> 기존 코드를 지우고 붙여넣기 → 저장(Ctrl+S).</p>
          <p><b>3.</b> <b>배포 → 새 배포 → 웹 앱</b> (실행 주체: 나 / 액세스: <b>모든 사용자</b>) → 배포 후 주소 복사.</p>
          <p><b>4.</b> 복사한 주소(<code>https://script.google.com/macros/s/.../exec</code>)를 아래에 붙여넣으세요!</p>
        </div>
        <button class="btn block" style="margin-bottom:8px" data-act="bk-p-copy-script">📋 Apps Script 코드 복사하기</button>
        ${pCopied ? `<p class="pin-msg ok">✅ Apps Script 코드를 복사했어요! 시트에 붙여넣으세요.</p>` : ""}
        <div class="en-form">
          <label class="field-label">Apps Script 웹 앱 주소 (자동 저장·불러오기)
            <input id="bkScriptUrl" class="field-input" type="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(pScriptInput)}" />
          </label>
          <label class="field-label">구글 시트 편집 주소 (바로 열기용)
            <input id="bkEditUrl" class="field-input" type="url" placeholder="https://docs.google.com/spreadsheets/d/.../edit" value="${esc(pEditInput)}" />
          </label>
          <div class="field-label">주간 독서 목표 권수
            <div class="filter" style="margin:4px 0 0">${goalOpts}</div>
          </div>
          ${syncMsg ? `<p class="sheet-status ${syncOk ? "ok" : "bad"}">${esc(syncMsg)}</p>` : ""}
          ${pNotice ? `<p class="pin-msg bad">${esc(pNotice)}</p>` : ""}
          <div class="menu-list">
            <button class="btn primary" data-act="bk-p-save-setup" ${syncing ? "disabled" : ""}>
              ${syncing ? "⏳ 연결 확인 중..." : "💾 저장하고 연결 테스트"}
            </button>
            <button class="btn" data-act="bk-p-back">목록으로</button>
          </div>
        </div>`;
    }

    const unsyncedCount = state.books.filter((b) => !b.synced).length;

    return `
      <h2>👨‍👩‍👧 보호자 메뉴 (금주의 독서)</h2>
      <div class="menu-list">
        ${curEdit
          ? `<a class="btn primary" href="${esc(curEdit)}" target="_blank" rel="noopener noreferrer">📝 구글 시트(geonu_book) 열기 ↗</a>
             <p class="muted">웹에서 저장한 독서 기록을 시트에서 바로 확인·수정할 수 있어요.</p>`
          : ""}
        ${curScript
          ? `<button class="btn" data-act="bk-p-sync" ${syncing ? "disabled" : ""}>
               ${syncing ? "⏳ 동기화 중..." : `🔄 구글 시트 지금 동기화${unsyncedCount ? ` (미전송 ${unsyncedCount}건)` : ""}`}
             </button>`
          : ""}
        <button class="btn ${curEdit ? "" : "primary"}" data-act="bk-p-setup">
          ⚙️ 자동 저장(Apps Script) 설정 ${curScript ? `· 연결됨 (${esc(formatSyncTime(state.lastSyncedAt))})` : "· 미연결"}
        </button>
      </div>
      ${syncMsg ? `<p class="sheet-status ${syncOk ? "ok" : "bad"}" style="margin:6px 0">${esc(syncMsg)}</p>` : ""}
      <div class="menu-list" style="margin-top:12px">
        <button class="btn again" data-act="bk-p-reset">🗑 이 기기 독서 기록만 초기화</button>
        <p class="muted">구글 시트 원본은 지워지지 않고 이 기기 캐시만 초기화돼요.</p>
      </div>
      <button class="btn block" data-act="parent-close">닫기</button>`;
  }

  async function handleParentAction(act, el) {
    switch (act) {
      case "bk-p-setup":
        pView = "setup";
        pScriptInput = getScriptUrl();
        pEditInput = getEditUrl();
        pGoalInput = state.weeklyGoal || defaultGoal();
        pCopied = false;
        pNotice = "";
        shell.renderParent();
        break;
      case "bk-p-goal":
        pGoalInput = Math.max(1, +el.dataset.v || 5);
        shell.renderParent();
        break;
      case "bk-p-copy-script":
        try {
          await navigator.clipboard.writeText(APPS_SCRIPT_CODE);
          pCopied = true;
        } catch (e) {
          pNotice = "자동 복사에 실패했어요. 저장소의 apps-script-book.gs 파일을 참고해 주세요.";
        }
        shell.renderParent();
        break;
      case "bk-p-save-setup": {
        const sEl = document.getElementById("bkScriptUrl");
        const eEl = document.getElementById("bkEditUrl");
        pScriptInput = (sEl ? sEl.value : pScriptInput).trim();
        pEditInput = (eEl ? eEl.value : pEditInput).trim();
        pNotice = "";
        state.scriptUrl = pScriptInput;
        state.editUrl = pEditInput;
        state.weeklyGoal = pGoalInput;
        save();
        if (pScriptInput) {
          shell.renderParent();
          const res = await syncWithSheet({ urlOverride: pScriptInput, silent: false });
          if (!res.ok) pNotice = res.msg;
          shell.renderParent();
        } else {
          syncMsg = "주간 목표와 주소를 저장했어요.";
          syncOk = true;
          resetParentView();
          shell.renderParent();
          render();
        }
        break;
      }
      case "bk-p-sync":
        shell.renderParent();
        await syncWithSheet({ silent: false });
        shell.renderParent();
        break;
      case "bk-p-reset":
        if (confirm("이 기기에 저장된 독서 기록 캐시와 별을 초기화할까요?")) {
          state.books = [];
          state.stars = 0;
          state.lastSyncedAt = 0;
          save();
          shell.closeModal();
          render();
        }
        break;
      case "bk-p-back":
        resetParentView();
        shell.renderParent();
        break;
    }
  }

  // ---------- 이벤트 ----------
  async function saveBookEntry() {
    if (savingBook) return;
    const dEl = document.getElementById("bkDate");
    const tEl = document.getElementById("bkTitle");
    const sEl = document.getElementById("bkSummary");
    const thEl = document.getElementById("bkThought");

    formDate = (dEl ? dEl.value : formDate) || todayStr();
    formTitle = (tEl ? tEl.value : formTitle).trim();
    formSummary = (sEl ? sEl.value : formSummary).trim();
    formThought = (thEl ? thEl.value : formThought).trim();

    if (!formTitle) {
      formNoticeOk = false;
      formNotice = "책 제목을 입력해 주세요!";
      renderToday();
      return;
    }

    const entry = {
      id: `bk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      date: formDate,
      week: weekLabelOf(formDate),
      title: formTitle,
      summary: formSummary,
      thought: formThought,
      rating: formRating,
      synced: false,
      createdAt: Date.now(),
    };

    state.books.unshift(entry);
    state.stars += 5;
    save();

    const scriptUrl = getScriptUrl();
    if (scriptUrl) {
      savingBook = true;
      formNoticeOk = true;
      formNotice = "구글 시트(geonu_book)에 저장하는 중...";
      render();
      try {
        await postToSheet({
          action: "add",
          id: entry.id,
          date: entry.date,
          week: entry.week,
          title: entry.title,
          summary: entry.summary,
          thought: entry.thought,
          rating: entry.rating,
        }, scriptUrl);
        entry.synced = true;
        state.lastSyncedAt = Date.now();
        save();
        formNoticeOk = true;
        formNotice = "✅ 구글 시트(geonu_book)에 자동 저장되었어요! ⭐+5";
      } catch (err) {
        formNoticeOk = false;
        formNotice = "📱 이 기기에 저장되었어요 (시트 전송 실패 — 나중에 🔄 동기화 가능)";
      } finally {
        savingBook = false;
      }
    } else {
      formNoticeOk = true;
      formNotice = "✅ 독서 기록이 저장되었어요! ⭐+5 (시트 자동 저장은 🔒 보호자 메뉴에서 연결)";
    }

    // 입력 칸 비우고 축하 연출
    formDate = todayStr();
    formTitle = "";
    formSummary = "";
    formThought = "";
    formRating = 5;
    shell.confetti();
    shell.speak("참 잘했어요! 멋진 독서 기록이에요!", "ko-KR");
    render();
  }

  function handleAppClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const act = el.dataset.act;

    switch (act) {
      case "bk-rate":
        formRating = Math.max(1, Math.min(5, +el.dataset.v || 5));
        // 입력 중인 텍스트가 날아가지 않게 별 버튼만 업데이트
        shell.$app.querySelectorAll(".star-pick").forEach((b) => {
          const on = +b.dataset.v <= formRating;
          b.classList.toggle("on", on);
          b.textContent = on ? "⭐" : "☆";
        });
        break;
      case "bk-save":
        saveBookEntry();
        break;
      case "bk-sync":
        syncWithSheet({ silent: false });
        break;
      case "bk-open":
        openBookModal(el.dataset.id);
        break;
      case "bk-filter":
        listFilter = el.dataset.v;
        render();
        break;
      case "bk-open-parent":
        resetParentView();
        shell.openParent();
        break;
    }
  }

  function handleAppInput(e) {
    const id = e.target && e.target.id;
    if (id === "bkDate") formDate = e.target.value;
    else if (id === "bkTitle") formTitle = e.target.value;
    else if (id === "bkSummary") formSummary = e.target.value;
    else if (id === "bkThought") formThought = e.target.value;
  }

  async function handleModalClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const act = el.dataset.act;

    if (act === "bk-modal-close") {
      shell.closeModal();
      return;
    }
    if (!modalBook) return;
    if (act === "bk-say") {
      const parts = [modalBook.title];
      if (modalBook.summary) parts.push(`내용: ${modalBook.summary}`);
      if (modalBook.thought) parts.push(`소감: ${modalBook.thought}`);
      shell.speak(parts.join(". "), "ko-KR");
    } else if (act === "bk-del") {
      if (!confirm(`"${modalBook.title}" 독서 기록을 삭제할까요?`)) return;
      const target = modalBook;
      state.books = state.books.filter((x) => x.id !== target.id);
      save();
      shell.closeModal();
      render();
      if (target.synced && getScriptUrl()) {
        try {
          await postToSheet({ action: "delete", id: target.id });
        } catch (err) { /* 무시 */ }
      }
    }
  }

  function handleModalInput(e) {
    const id = e.target && e.target.id;
    if (id === "bkScriptUrl") pScriptInput = e.target.value;
    else if (id === "bkEditUrl") pEditInput = e.target.value;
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
    const thisWeekCount = getThisWeekBooks().length;
    const goal = state.weeklyGoal || 5;
    return {
      icon: "📖",
      title: "금주의 독서 현황",
      subtitle: `${weekLabelOf(todayStr())} · ${thisWeekCount}/${goal}권 (전체 ${state.books.length}권)`,
      stars: state.stars,
      tabLabels: ["책 기록", "읽은 책", "독서 현황"],
    };
  }

  window.ReadingApp = {
    init(s) { shell = s; },
    render,
    getHeaderInfo,
    getView: () => view,
    setView(v) { view = v; },
    isInActiveQuiz: () => false,
    clearModalState() {
      modalBook = null;
      resetParentView();
    },
    handleAppClick,
    handleAppChange: handleAppInput,
    handleAppInput,
    handleModalClick,
    handleModalInput,
    renderParentMenu,
    handleParentAction,
    syncIfStale,
    _weekLabelOf: weekLabelOf,
    _weekStartStr: weekStartStr,
  };
})();
