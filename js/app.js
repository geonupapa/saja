(() => {
  "use strict";

  const STORE_KEY = "saja-progress-v1";
  const $app = document.getElementById("app");
  const $modal = document.getElementById("modal");
  const $modalBody = document.getElementById("modalBody");
  const canSpeak = "speechSynthesis" in window;

  // ---------- 저장 ----------
  const fresh = () => ({ unlocked: 1, completed: {}, seen: {}, known: {}, weak: {}, stars: 0, pos: 0 });
  let state = load();

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && typeof s === "object" && typeof s.unlocked === "number") {
        const merged = Object.assign(fresh(), s);
        // 틀린(weak) 항목이 외움(known)에도 남아있던 기존 상태 자동 보정
        Object.keys(merged.weak || {}).forEach((k) => { delete merged.known[k]; });
        return merged;
      }
    } catch (e) { /* 저장소를 쓸 수 없으면 새로 시작 */ }
    return fresh();
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 무시 */ }
  }

  // ---------- 날짜 ----------
  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  // 전날까지 끝낸 공부가 있으면 오늘 새 카드 5장을 연다
  function refreshUnlock() {
    const last = state.unlocked - 1;
    const done = state.completed[last];
    if (done && done.date < todayStr() && state.unlocked < TOTAL_DAYS) {
      state.unlocked += 1;
      state.pos = 0;
      save();
    }
  }
  function unlockNextDay() {
    if (!(state.completed[dayIdx()] && state.unlocked < TOTAL_DAYS)) return false;
    state.unlocked += 1;
    state.pos = 0;
    save();
    return true;
  }

  // ---------- 도우미 ----------
  const dayIdx = () => state.unlocked - 1;
  const itemsOfDay = (d) => IDIOMS.slice(d * PER_DAY, d * PER_DAY + PER_DAY);
  const learnedItems = () => IDIOMS.slice(0, state.unlocked * PER_DAY);
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const pick = (arr, n) => shuffle(arr).slice(0, n);

  function speak(text, lang = "ko-KR") {
    if (!canSpeak) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 0.85;
    const prefix = lang.slice(0, 2).toLowerCase();
    const voices = window.speechSynthesis.getVoices();
    const exact = voices.find((v) => v.lang && v.lang.toLowerCase() === lang.toLowerCase());
    const match = exact || voices.find((v) => v.lang && v.lang.toLowerCase().startsWith(prefix));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
  }

  function confetti() {
    const box = document.getElementById("confetti");
    const bits = ["⭐", "🎉", "🌟", "💛", "🎈", "✨"];
    for (let i = 0; i < 36; i++) {
      const el = document.createElement("i");
      el.textContent = bits[i % bits.length];
      el.style.left = Math.random() * 100 + "vw";
      el.style.animationDuration = 1.8 + Math.random() * 1.6 + "s";
      el.style.animationDelay = Math.random() * 0.5 + "s";
      box.appendChild(el);
      setTimeout(() => el.remove(), 4200);
    }
  }

  // ---------- 과목 전환 (사자성어 / 영어단어 / 금주의 독서) ----------
  const SUBJECT_KEY = "saja-subject-v1";
  let subject = "saja";
  try {
    const savedSubj = localStorage.getItem(SUBJECT_KEY);
    if (savedSubj === "english" || savedSubj === "saja" || savedSubj === "reading") subject = savedSubj;
  } catch (e) { /* 무시 */ }

  // ---------- 화면 상태 ----------
  let view = "today";
  let mode = "cards"; // cards | quiz | done
  let flipped = false;
  let quiz = null;
  let reviewFilter = "all";
  let modalItem = null;
  let modalFlipped = false;

  // ---------- 카드 ----------
  function cardHTML(it, { num, isFlipped }) {
    const syl = [...it.w].map((c) => `<span class="syl">${c}</span>`).join("");
    // 훈음 "가운데 중" → 훈(가운데)과 음(중)을 두 줄로 나눠 좁은 화면에서도 가지런하게
    const hj = [...it.h].map((c, i) => {
      const k = it.hun[i].lastIndexOf(" ");
      const hun = it.hun[i].slice(0, k), eum = it.hun[i].slice(k + 1);
      return `<div class="hj"><b>${c}</b><span class="hun">${hun}</span><em class="eum">${eum}</em></div>`;
    }).join("");
    // 강조한 사자성어와 뒤에 붙는 조사(을, 이에요 등)가 줄바꿈으로 떨어지지 않게 묶기
    const ex = it.ex.replace(new RegExp(`${it.w}([^\\s.,!?]*)`, "g"),
      (_, tail) => `<span class="nw"><mark>${it.w}</mark>${tail}</span>`);
    const spk = canSpeak ? `<button class="speak" data-act="say" data-id="${it.id}" aria-label="읽어 주기">🔊</button>` : "";
    return `
      <div class="card-wrap">
        <div class="card ${isFlipped ? "flipped" : ""}" data-act="flip" role="button" aria-label="카드 뒤집기">
          <div class="face front">
            ${num ? `<span class="card-num">${num}</span>` : ""}
            ${spk}
            <div class="big-emoji">${it.e}</div>
            <div class="syllables">${syl}</div>
            <div class="hanja-line">${it.h}</div>
            <div class="tap-hint">👆 카드를 누르면 뜻이 나와요</div>
          </div>
          <div class="face back">
            <div class="back-head">
              <div class="back-title"><small>${it.e}</small>${it.w}</div>
              ${canSpeak ? `<button class="speak" data-act="sayall" data-id="${it.id}" aria-label="뜻 읽어 주기">🔊</button>` : ""}
            </div>
            <div class="hanja-grid">${hj}</div>
            <div class="box lit"><h4>🔍 글자 그대로 풀면</h4><p>${it.lit}</p></div>
            <div class="box mean"><h4>💡 이런 뜻이에요</h4><p>${it.m}</p></div>
            <div class="box ex"><h4>✏️ 이렇게 써요</h4><p>${ex}</p></div>
          </div>
        </div>
      </div>`;
  }

  // ---------- 오늘 공부 ----------
  function renderToday() {
    const d = dayIdx();
    const items = itemsOfDay(d);
    const allDone = state.completed[TOTAL_DAYS - 1];

    if (mode === "quiz") return renderQuiz();

    if (state.completed[d] && mode !== "cards-again") {
      if (allDone) {
        $app.innerHTML = `
          <div class="panel">
            <div class="huge">🏆</div>
            <h2>사자성어 박사 탄생!</h2>
            <p>사자성어 ${IDIOMS.length}개를 모두 공부했어요. 정말 대단해요!</p>
            <p class="muted">복습 탭에서 다시 보며 잊지 않게 해요.</p>
          </div>
          <button class="btn primary block" data-act="go-review">🔁 복습하러 가기</button>`;
        return;
      }
      const sc = state.completed[d].score;
      $app.innerHTML = `
        <div class="panel">
          <div class="huge">🎉</div>
          <h2>${d + 1}일째 공부 끝!</h2>
          <p>방금 퀴즈에서 <b>${sc}개</b> 맞혔어요.</p>
          <p>내일 해도 되고, 원하면 <b>${d + 2}일째 카드 5장</b>을 지금 이어서 할 수도 있어요!</p>
        </div>
        <button class="btn primary block" data-act="open-next-now">⏩ ${d + 2}일째 카드 5장 더 공부하기!</button>
        <div class="row">
          <button class="btn" data-act="again-cards">📖 방금 카드 다시 보기</button>
          <button class="btn" data-act="go-review">🔁 복습하기</button>
        </div>`;
      return;
    }

    const pos = Math.min(state.pos, items.length - 1);
    const it = items[pos];
    const allSeen = items.every((x) => state.seen[x.id]);
    const dots = items.map((x, i) => {
      const cls = state.known[x.id] ? "known" : state.weak[x.id] ? "weak-dot" : state.seen[x.id] ? "seen" : "";
      return `<button class="dot ${cls} ${i === pos ? "current" : ""}" data-act="goto" data-i="${i}" aria-label="${i + 1}번째 카드">${state.known[x.id] ? "✓" : i + 1}</button>`;
    }).join("");

    const firstTime = d === 0 && !Object.keys(state.seen).length;

    $app.innerHTML = `
      ${firstTime ? `<div class="panel"><p>👋 안녕! 사자성어는 <b class="nw">네 글자로 된</b> <b class="nw">지혜로운 말</b>이에요.</p><p>카드를 눌러 뜻을 보고, 다 외우면 퀴즈를 풀어요!</p></div>` : ""}
      <div class="progress">${dots}</div>
      ${cardHTML(it, { num: `${pos + 1} / ${items.length}`, isFlipped: flipped })}
      <div id="sajaControls">
        ${sajaControlsHTML(pos, items.length, allSeen)}
      </div>`;
  }

  function sajaControlsHTML(pos, len, allSeen) {
    return `
      ${flipped ? `
        <div class="row">
          <button class="btn again" data-act="weak">🔁 다시 볼래요</button>
          <button class="btn good" data-act="know">😊 외웠어요!</button>
        </div>` : `
        <div class="row">
          <button class="btn nav-arrow" data-act="prev" ${pos === 0 ? "disabled" : ""} aria-label="이전 카드">◀</button>
          <button class="btn primary" data-act="flip">🙌 뜻 보기</button>
          <button class="btn nav-arrow" data-act="next" ${pos === len - 1 ? "disabled" : ""} aria-label="다음 카드">▶</button>
        </div>`}
      <div class="row">
        <button class="btn block ${allSeen ? "primary" : "lock"}" data-act="start-quiz" ${allSeen ? "" : "disabled"}>
          ${allSeen ? "🎯 오늘의 퀴즈 풀기!" : `🔒 5장을 다 보면 퀴즈가 열려요`}
        </button>
      </div>`;
  }

  function moveCard(delta) {
    const n = itemsOfDay(dayIdx()).length;
    state.pos = Math.max(0, Math.min(n - 1, state.pos + delta));
    flipped = false;
    save();
    render();
  }

  // ---------- 퀴즈 ----------
  function makeQuestion(it, pool) {
    const others = pool.filter((x) => x.id !== it.id);
    const fill = others.length >= 2 ? others : IDIOMS.filter((x) => x.id !== it.id);
    const type = pick(["meaning", "blank", "picture"], 1)[0];

    if (type === "blank") {
      const front = Math.random() < 0.5; // 앞 두 글자 or 뒤 두 글자 가리기
      const part = (w) => (front ? w.slice(0, 2) : w.slice(2));
      const answer = part(it.w);
      const wrongs = [...new Set(shuffle(fill).map((x) => part(x.w)).filter((p) => p !== answer))].slice(0, 2);
      const shown = [...it.w].map((c, i) =>
        (front ? i < 2 : i >= 2) ? `<span class="syl q">?</span>` : `<span class="syl">${c}</span>`).join("");
      return {
        it, answer, choices: shuffle([answer, ...wrongs]),
        prompt: `<p>빈칸에 들어갈 글자는?</p><div class="blank">${shown}</div><p class="muted">힌트: ${it.m}</p>`,
      };
    }
    const wrongs = pick(fill, 2).map((x) => x.w);
    const choices = shuffle([it.w, ...wrongs]);
    if (type === "picture") {
      return { it, answer: it.w, choices,
        prompt: `<div class="big-emoji" style="font-size:56px">${it.e}</div><p>“${it.lit}”</p><p class="muted">이런 사자성어는 무엇일까요?</p>` };
    }
    return { it, answer: it.w, choices,
      prompt: `<p>💡 <b>${it.m}</b></p><p class="muted">이런 뜻을 가진 사자성어는 무엇일까요?</p>` };
  }

  function startQuiz(kind) {
    const pool = kind === "today" ? itemsOfDay(dayIdx()) : learnedItems();
    const targets = kind === "today" ? shuffle(pool) : pick(pool, 5);
    const distractPool = learnedItems();
    quiz = { kind, list: targets.map((it) => makeQuestion(it, distractPool)), i: 0, score: 0, wrongs: [], answered: null };
    view = "today";
    mode = "quiz";
    render();
  }

  function renderQuiz() {
    const q = quiz.list[quiz.i];
    if (!q) return renderQuizEnd();
    const pct = (quiz.i / quiz.list.length) * 100;
    const ans = quiz.answered;
    const choiceBtns = q.choices.map((c) => {
      let cls = "";
      if (ans) {
        if (c === q.answer) cls = "right";
        else if (c === ans) cls = "wrong";
      }
      return `<button class="choice ${cls}" data-act="answer" data-v="${c}" ${ans ? "disabled" : ""}>${c}</button>`;
    }).join("");
    const correct = ans && ans === q.answer;
    $app.innerHTML = `
      <div class="quiz-top">
        <span>${quiz.kind === "today" ? "🎯 오늘의 퀴즈" : "🔁 복습 퀴즈"}</span>
        <span>${quiz.i + 1} / ${quiz.list.length}</span>
      </div>
      <div class="quiz-bar"><i style="width:${pct}%"></i></div>
      <div class="panel question">${q.prompt}</div>
      <div class="choices">${choiceBtns}</div>
      <div class="feedback ${ans ? (correct ? "ok" : "no") : ""}">
        ${ans ? (correct ? "⭕ 딩동댕! 정답이에요! ⭐+1" : `❌ 아쉬워요! 정답은 <b>${q.it.w}</b>예요.`) : ""}
      </div>
      ${ans && !correct ? `<button class="btn primary block" data-act="quiz-next">다음 문제 ▶</button>` : ""}
      <div class="row"><button class="btn small" data-act="quit-quiz">✕ 그만하기</button></div>`;
  }

  function answer(v) {
    if (!quiz || quiz.answered) return;
    const curQuiz = quiz;
    const q = curQuiz.list[curQuiz.i];
    curQuiz.answered = v;
    if (v === q.answer) {
      curQuiz.score += 1;
      state.stars += 1;
      state.known[q.it.id] = true;
      delete state.weak[q.it.id];
      save();
      updateHeader();
      speak("딩동댕");
      renderQuiz();
      setTimeout(() => {
        if (quiz === curQuiz && quiz.answered) nextQuestion();
      }, 1100);
    } else {
      state.weak[q.it.id] = true;
      delete state.known[q.it.id];
      curQuiz.wrongs.push(q.it);
      save();
      renderQuiz();
    }
  }
  function nextQuestion() {
    if (!quiz || !quiz.answered) return;
    quiz.i += 1;
    quiz.answered = null;
    renderQuiz();
  }

  function renderQuizEnd() {
    const { score, list, kind } = quiz;
    const pass = score >= Math.ceil(list.length * 0.6);
    if (kind === "today" && pass && !quiz.ended) {
      state.completed[dayIdx()] = { date: todayStr(), score };
      save();
      confetti();
      speak("참 잘했어요! 도장 쾅!");
    }
    updateHeader();
    const face = score === list.length ? "🥳" : pass ? "😄" : "💪";
    let msg;
    if (kind === "today") {
      msg = pass
        ? `<p>오늘 공부를 마쳤어요! 도장판에 <b>도장 쾅!</b> 🏅</p>`
        : `<p>조금만 더 하면 돼요!</p><p>카드를 한 번 더 보고 다시 도전해요.</p><p class="muted">5문제 중 3개 이상 맞히면 도장을 받아요.</p>`;
    } else {
      msg = `<p>복습 최고! 별을 모았어요.</p>`;
    }
    const canDoMore = kind === "today" && pass && state.unlocked < TOTAL_DAYS;
    const wrongBox = quiz.wrongs && quiz.wrongs.length
      ? `<div class="wrong-summary">
           <h4>❌ 틀린 사자성어 (${quiz.wrongs.length}개)</h4>
           <ul>${quiz.wrongs.map((w) => `<li><b>${w.w}</b> — ${w.m}</li>`).join("")}</ul>
         </div>`
      : "";
    $app.innerHTML = `
      <div class="panel">
        <div class="huge">${face}</div>
        <h2>${list.length}문제 중 ${score}개 정답!</h2>
        <p>${"⭐".repeat(score)}${"☆".repeat(list.length - score)}</p>
        ${msg}
        ${wrongBox}
      </div>
      ${kind === "today" && !pass
        ? `<div class="row"><button class="btn" data-act="back-cards">📖 카드 다시 보기</button><button class="btn primary" data-act="retry-quiz">🎯 다시 도전</button></div>`
        : canDoMore
          ? `<div class="row"><button class="btn" data-act="finish">👍 여기까지!</button><button class="btn primary" data-act="open-next-now">⏩ 다음 5장 더 하기</button></div>`
          : `<button class="btn primary block" data-act="${kind === "today" ? "finish" : "go-review"}">좋아요! 👍</button>`}`;
    quiz.ended = true;
  }

  // ---------- 복습 ----------
  function renderReview() {
    const learned = learnedItems();
    const list = reviewFilter === "weak" ? learned.filter((x) => state.weak[x.id]) : learned;
    const groups = {};
    list.forEach((x) => { (groups[Math.floor(x.id / PER_DAY)] ||= []).push(x); });
    const weakCount = learned.filter((x) => state.weak[x.id]).length;

    const groupHTML = Object.keys(groups).sort((a, b) => b - a).map((d) => `
      <div class="day-group">
        <h3>${+d + 1}일째 ${state.completed[d] ? "🏅" : "📖"}</h3>
        <div class="mini-grid">
          ${groups[d].map((x) => `
            <button class="mini ${state.weak[x.id] ? "weak" : ""}" data-act="open" data-id="${x.id}">
              <div class="e">${x.e}</div>
              <div class="w">${x.w}</div>
              <div class="h">${x.h}</div>
            </button>`).join("")}
        </div>
      </div>`).join("");

    $app.innerHTML = `
      <button class="btn primary block" data-act="review-quiz">🎲 섞어서 복습 퀴즈 풀기</button>
      <div class="filter" style="margin-top:16px">
        <button class="chip ${reviewFilter === "all" ? "on" : ""}" data-act="filter" data-v="all">전체 ${learned.length}</button>
        <button class="chip ${reviewFilter === "weak" ? "on" : ""}" data-act="filter" data-v="weak">🤔 헷갈려요 ${weakCount}</button>
      </div>
      ${list.length ? groupHTML : `<div class="panel"><div class="huge">🙌</div><p>헷갈리는 사자성어가 없어요!</p></div>`}`;
  }

  // ---------- 도장판 ----------
  function renderStamps() {
    const doneDays = Object.keys(state.completed).length;
    const knownCount = Object.keys(state.known).length;
    const stamps = Array.from({ length: TOTAL_DAYS }, (_, d) => {
      const c = state.completed[d];
      if (c) return `<div class="stamp done"><span><b>참!</b>${d + 1}일</span></div>`;
      return `<div class="stamp ${d === dayIdx() ? "now" : ""}">${d + 1}</div>`;
    }).join("");
    $app.innerHTML = `
      <div class="panel">
        <h2>🏅 나의 도장판</h2>
        <p class="muted">하루 공부를 마치면 도장을 하나 받아요.</p>
        <div class="stamp-grid">${stamps}</div>
        <div class="stat-row">
          <div class="stat"><b>${doneDays}</b><span>받은 도장</span></div>
          <div class="stat"><b>${knownCount}</b><span>외운 사자성어</span></div>
          <div class="stat"><b>${state.stars}</b><span>모은 별</span></div>
        </div>
        <button class="parent-btn" data-act="parent">🔒 보호자 메뉴</button>
      </div>`;
  }

  // ---------- 보호자 메뉴 (비밀번호 잠금) ----------
  const PARENT_PIN = "4633";
  let parent = null; // { unlocked, buf, msg, bad }

  function openParent() {
    parent = { unlocked: false, buf: "", msg: "", bad: false };
    modalItem = null;
    $modal.classList.add("parent-modal");
    renderParent();
    $modal.hidden = false;
  }

  function renderParent() {
    const p = parent;
    let body;
    if (!p.unlocked) {
      const dots = Array.from({ length: PARENT_PIN.length }, (_, i) => `<i class="${i < p.buf.length ? "on" : ""}"></i>`).join("");
      const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k) => {
        if (!k) return `<span></span>`;
        if (k === "del") return `<button class="key del" data-act="pin-del" aria-label="지우기">⌫</button>`;
        return `<button class="key" data-act="pin" data-v="${k}">${k}</button>`;
      }).join("");
      body = `
        <h2>🔒 보호자 메뉴</h2>
        <p class="muted">보호자 비밀번호 4자리를 눌러 주세요.</p>
        <div class="pin-dots ${p.bad ? "bad" : ""}">${dots}</div>
        <p class="pin-msg bad">${p.msg || "&nbsp;"}</p>
        <div class="keypad">${keys}</div>`;
    } else if (subject === "english" && window.EnglishApp) {
      body = window.EnglishApp.renderParentMenu();
    } else if (subject === "reading" && window.ReadingApp) {
      body = window.ReadingApp.renderParentMenu();
    } else {
      const canOpenNext = state.completed[dayIdx()] && state.unlocked < TOTAL_DAYS;
      body = `
        <h2>👨‍👩‍👧 보호자 메뉴</h2>
        <div class="menu-list">
          <button class="btn" data-act="open-next" ${canOpenNext ? "" : "disabled"}>⏩ 다음 날 카드 미리 열기</button>
          <p class="muted">${canOpenNext ? "오늘 공부를 마쳐서 다음 카드 5장을 지금 열 수 있어요." : "오늘 퀴즈까지 마치면 열 수 있어요."}</p>
          <button class="btn again" data-act="reset">🗑 공부 기록 모두 지우기</button>
          <p class="muted">기록은 이 기기의 브라우저에만 저장돼요.</p>
        </div>
        <button class="btn block" data-act="parent-close">닫기</button>`;
    }
    $modalBody.innerHTML = `<div class="panel parent-box">${body}</div>`;
  }

  function pinInput(d) {
    const p = parent;
    if (!p || p.unlocked || p.buf.length >= PARENT_PIN.length) return;
    p.buf += d;
    p.msg = ""; p.bad = false;
    renderParent();
    if (p.buf.length < PARENT_PIN.length) return;
    setTimeout(() => {
      if (parent !== p) return;
      if (p.buf === PARENT_PIN) p.unlocked = true;
      else { p.msg = "비밀번호가 맞지 않아요."; p.bad = true; }
      p.buf = "";
      renderParent();
    }, 150);
  }

  function parentAction(act, el) {
    const p = parent;
    if (act === "pin") return pinInput(el.dataset.v);
    if (act === "pin-del") { p.buf = p.buf.slice(0, -1); return renderParent(); }
    if (act === "parent-close") return closeModal();
    if (subject === "english" && window.EnglishApp && act.startsWith("en-p-")) {
      return window.EnglishApp.handleParentAction(act, el);
    }
    if (subject === "reading" && window.ReadingApp && act.startsWith("bk-p-")) {
      return window.ReadingApp.handleParentAction(act, el);
    }
    switch (act) {
      case "open-next":
        if (!unlockNextDay()) return;
        closeModal();
        mode = "cards"; view = "today"; flipped = false; render();
        break;
      case "reset":
        if (confirm("모든 공부 기록(도장, 별)을 지울까요? 되돌릴 수 없어요.")) {
          state = fresh(); save();
          closeModal();
          mode = "cards"; view = "today"; flipped = false; render();
        }
        break;
    }
  }

  // ---------- 모달 ----------
  function openModal(id) {
    parent = null;
    $modal.classList.remove("parent-modal");
    modalItem = IDIOMS[id];
    modalFlipped = true;
    renderModal();
    $modal.hidden = false;
  }
  function openCustomModal(html) {
    parent = null;
    modalItem = null;
    $modal.classList.add("parent-modal");
    $modalBody.innerHTML = html;
    $modal.hidden = false;
  }
  function showModal() {
    parent = null;
    modalItem = null;
    $modal.classList.remove("parent-modal");
    $modal.hidden = false;
  }
  function renderModal() {
    $modalBody.innerHTML = cardHTML(modalItem, { isFlipped: modalFlipped });
  }
  function closeModal() {
    $modal.hidden = true;
    $modal.classList.remove("parent-modal");
    modalItem = null;
    parent = null;
    if (window.EnglishApp) window.EnglishApp.clearModalState();
    if (window.ReadingApp) window.ReadingApp.clearModalState();
    if (canSpeak) window.speechSynthesis.cancel();
  }

  // ---------- 공통 ----------
  function setActiveTab(v) {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === v));
  }

  function setTabBar(labels, icons) {
    document.getElementById("firstTabText").textContent = labels[0];
    document.getElementById("secondTabText").textContent = labels[1];
    document.getElementById("thirdTabText").textContent = labels[2];
    document.getElementById("firstTabIcon").textContent = icons[0];
    document.getElementById("secondTabIcon").textContent = icons[1];
    document.getElementById("thirdTabIcon").textContent = icons[2];
  }

  function updateHeader() {
    document.querySelectorAll(".subj-btn").forEach((b) => {
      const on = b.dataset.subject === subject;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });

    if (subject === "english" && window.EnglishApp) {
      const info = window.EnglishApp.getHeaderInfo();
      document.getElementById("brandIcon").textContent = info.icon;
      document.getElementById("brandTitle").textContent = info.title;
      document.getElementById("dayLabel").textContent = info.subtitle;
      document.getElementById("starCount").textContent = info.stars;
      setTabBar([info.firstTabLabel, "복습", "도장판"], ["📖", "🔁", "🏅"]);
      return;
    }

    if (subject === "reading" && window.ReadingApp) {
      const info = window.ReadingApp.getHeaderInfo();
      document.getElementById("brandIcon").textContent = info.icon;
      document.getElementById("brandTitle").textContent = info.title;
      document.getElementById("dayLabel").textContent = info.subtitle;
      document.getElementById("starCount").textContent = info.stars;
      setTabBar(info.tabLabels || ["책 기록", "읽은 책", "독서 현황"], ["✍️", "📚", "🏅"]);
      return;
    }

    document.getElementById("brandIcon").textContent = "📚";
    document.getElementById("brandTitle").textContent = "하루 다섯 사자성어";
    document.getElementById("starCount").textContent = state.stars;
    const d = dayIdx();
    document.getElementById("dayLabel").textContent = `${d + 1}일째 공부 · 전체 ${TOTAL_DAYS}일`;
    setTabBar(["오늘 공부", "복습", "도장판"], ["📖", "🔁", "🏅"]);
  }

  function switchSubject(next) {
    if (next !== "saja" && next !== "english" && next !== "reading") return;
    if (next === subject) return;
    const inQuiz = subject === "english"
      ? (window.EnglishApp && window.EnglishApp.isInActiveQuiz())
      : subject === "saja"
        ? (mode === "quiz" && quiz && !quiz.ended)
        : false;
    if (inQuiz && !confirm("풀던 퀴즈를 그만하고 과목을 바꿀까요?")) return;
    if (subject === "saja") {
      if (mode === "quiz") { mode = "cards"; quiz = null; }
      if (mode === "cards-again") mode = "cards";
      flipped = false;
    } else if (subject === "english" && window.EnglishApp) {
      window.EnglishApp.setView(window.EnglishApp.getView());
    }
    if (canSpeak) window.speechSynthesis.cancel();
    subject = next;
    try { localStorage.setItem(SUBJECT_KEY, subject); } catch (e) { /* 무시 */ }
    render();
    if (subject === "english" && window.EnglishApp) window.EnglishApp.syncIfStale();
    if (subject === "reading" && window.ReadingApp) window.ReadingApp.syncIfStale();
    window.scrollTo(0, 0);
  }

  function render() {
    if (subject === "english" && window.EnglishApp) {
      window.EnglishApp.render();
      return;
    }
    if (subject === "reading" && window.ReadingApp) {
      window.ReadingApp.render();
      return;
    }
    updateHeader();
    setActiveTab(view);
    if (view === "today") renderToday();
    else if (view === "review") renderReview();
    else renderStamps();
  }

  function sayItem(id, full) {
    const it = IDIOMS[id];
    speak(full ? `${it.w}. ${it.m} 예를 들면, ${it.ex}` : it.w);
  }

  // ---------- 이벤트 ----------
  $app.addEventListener("click", (e) => {
    if (subject === "english" && window.EnglishApp) {
      return window.EnglishApp.handleAppClick(e);
    }
    if (subject === "reading" && window.ReadingApp) {
      return window.ReadingApp.handleAppClick(e);
    }
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const act = el.dataset.act;
    const items = itemsOfDay(dayIdx());
    const cur = items[Math.min(state.pos, items.length - 1)];

    switch (act) {
      case "say": e.stopPropagation(); sayItem(+el.dataset.id, false); break;
      case "sayall": e.stopPropagation(); sayItem(+el.dataset.id, true); break;
      case "flip": {
        flipped = !flipped;
        if (flipped) {
          state.seen[cur.id] = true;
          save();
        }
        const cardEl = $app.querySelector(".card");
        const ctrlEl = document.getElementById("sajaControls");
        if (cardEl && ctrlEl) {
          cardEl.classList.toggle("flipped", flipped);
          const pos = Math.min(state.pos, items.length - 1);
          const allSeen = items.every((x) => state.seen[x.id]);
          ctrlEl.innerHTML = sajaControlsHTML(pos, items.length, allSeen);
          const dot = $app.querySelector(`.dot[data-i="${pos}"]`);
          if (dot && flipped && !state.known[cur.id]) dot.classList.add("seen");
        } else {
          renderToday();
        }
        break;
      }
      case "prev": moveCard(-1); break;
      case "next": moveCard(1); break;
      case "goto": state.pos = +el.dataset.i; flipped = false; save(); render(); break;
      case "know":
        state.known[cur.id] = true;
        delete state.weak[cur.id];
        save();
        if (state.pos < items.length - 1) moveCard(1);
        else { flipped = false; render(); }
        break;
      case "weak":
        state.weak[cur.id] = true;
        delete state.known[cur.id];
        save();
        if (state.pos < items.length - 1) moveCard(1);
        else { flipped = false; render(); }
        break;
      case "start-quiz": startQuiz("today"); break;
      case "retry-quiz": startQuiz("today"); break;
      case "review-quiz": startQuiz("review"); break;
      case "answer": answer(el.dataset.v); break;
      case "quiz-next": nextQuestion(); break;
      case "quit-quiz":
        if (quiz.kind === "review") view = "review";
        mode = "cards"; quiz = null; flipped = false; render(); break;
      case "back-cards": mode = "cards"; quiz = null; state.pos = 0; flipped = false; render(); break;
      case "finish": mode = "cards"; quiz = null; render(); break;
      case "open-next-now":
        if (!unlockNextDay()) return;
        mode = "cards"; quiz = null; flipped = false; render();
        window.scrollTo(0, 0);
        break;
      case "again-cards": mode = "cards-again"; state.pos = 0; flipped = false; render(); break;
      case "go-review": mode = "cards"; quiz = null; view = "review"; render(); break;
      case "filter": reviewFilter = el.dataset.v; render(); break;
      case "open": openModal(+el.dataset.id); break;
      case "parent": openParent(); break;
    }
  });

  $app.addEventListener("change", (e) => {
    if (subject === "english" && window.EnglishApp) {
      window.EnglishApp.handleAppChange(e);
    } else if (subject === "reading" && window.ReadingApp) {
      window.ReadingApp.handleAppChange(e);
    }
  });

  $app.addEventListener("input", (e) => {
    if (subject === "reading" && window.ReadingApp) {
      window.ReadingApp.handleAppInput(e);
    }
  });

  $modal.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (e.target === $modal || e.target.closest(".modal-close")) return closeModal();
    if (!el || el.disabled) return;
    if (parent) return parentAction(el.dataset.act, el);
    if (subject === "english" && window.EnglishApp) return window.EnglishApp.handleModalClick(e);
    if (subject === "reading" && window.ReadingApp) return window.ReadingApp.handleModalClick(e);
    if (el.dataset.act === "say") { e.stopPropagation(); sayItem(+el.dataset.id, false); }
    else if (el.dataset.act === "sayall") { e.stopPropagation(); sayItem(+el.dataset.id, true); }
    else if (el.dataset.act === "flip") {
      modalFlipped = !modalFlipped;
      const cardEl = $modalBody.querySelector(".card");
      if (cardEl) cardEl.classList.toggle("flipped", modalFlipped);
      else renderModal();
    }
  });

  $modal.addEventListener("input", (e) => {
    if (subject === "english" && window.EnglishApp) {
      window.EnglishApp.handleModalInput(e);
    } else if (subject === "reading" && window.ReadingApp) {
      window.ReadingApp.handleModalInput(e);
    }
  });

  document.addEventListener("keydown", (e) => {
    if ($modal.hidden) return;
    if (e.key === "Escape") closeModal();
    else if (parent && !parent.unlocked) {
      if (/^[0-9]$/.test(e.key)) pinInput(e.key);
      else if (e.key === "Backspace") parentAction("pin-del");
    }
  });

  document.querySelectorAll(".subj-btn").forEach((b) => b.addEventListener("click", () => {
    switchSubject(b.dataset.subject);
  }));

  const $parentTrigger = document.getElementById("parentTrigger");
  if ($parentTrigger) {
    $parentTrigger.addEventListener("click", () => {
      if (subject === "english" && window.EnglishApp) window.EnglishApp.clearModalState();
      if (subject === "reading" && window.ReadingApp) window.ReadingApp.clearModalState();
      openParent();
    });
  }

  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
    if (subject === "english" && window.EnglishApp) {
      if (window.EnglishApp.isInActiveQuiz() && !confirm("퀴즈를 그만할까요?")) return;
      window.EnglishApp.setView(t.dataset.view);
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (subject === "reading" && window.ReadingApp) {
      window.ReadingApp.setView(t.dataset.view);
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (mode === "quiz" && quiz && !quiz.ended && !confirm("퀴즈를 그만할까요?")) return;
    if (mode === "quiz") { mode = "cards"; quiz = null; }
    if (mode === "cards-again") mode = "cards";
    view = t.dataset.view;
    flipped = false;
    render();
    window.scrollTo(0, 0);
  }));

  // 날짜가 바뀐 채로 앱을 켜 두었을 때도 새 카드/오늘 시험/금주의 독서 상태가 반영되도록
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      const before = state.unlocked;
      refreshUnlock();
      if (state.unlocked !== before && subject === "saja") { mode = "cards"; render(); }
      if (window.EnglishApp) {
        window.EnglishApp.syncIfStale();
        if (subject === "english" && !window.EnglishApp.isInActiveQuiz()) render();
      }
      if (window.ReadingApp) {
        window.ReadingApp.syncIfStale();
      }
    }
  });
  if (canSpeak) {
    window.speechSynthesis.getVoices(); // 목소리 목록 미리 불러오기
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  // 공통 쉘 API
  const sharedShell = {
    $app,
    $modal,
    $modalBody,
    canSpeak,
    speak,
    confetti,
    updateHeader,
    setActiveTab,
    openParent,
    renderParent,
    openCustomModal,
    showModal,
    closeModal,
    switchSubject,
    getSubject: () => subject,
  };

  if (window.EnglishApp) {
    window.EnglishApp.init(sharedShell);
    window.addEventListener("hashchange", () => window.EnglishApp.checkImportHash());
  }
  if (window.ReadingApp) {
    window.ReadingApp.init(sharedShell);
  }

  refreshUnlock();
  render();
  if (window.EnglishApp) {
    window.EnglishApp.checkImportHash();
    window.EnglishApp.syncIfStale();
  }
  if (window.ReadingApp) {
    window.ReadingApp.syncIfStale();
  }
})();
