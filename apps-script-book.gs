// ============================================================
// geonu_book 구글 시트 자동 저장용 Google Apps Script (Code.gs)
//
// [설치 방법 — 최초 1회, 약 1분]
// 1. geonu_book 구글 시트 열기 → 상단 메뉴 [확장 프로그램] → [Apps Script]
// 2. 기존 코드를 모두 지우고 아래 코드 전체를 붙여넣기 → 저장(Ctrl+S)
// 3. 우측 상단 [배포] → [새 배포] → 유형 선택: [웹 앱]
//    - 실행 주체: 나
//    - 액세스 권한이 있는 사용자: 모든 사용자
// 4. [배포] 클릭 → 권한 승인 → 나온 웹 앱 URL (https://script.google.com/macros/s/.../exec) 복사
// 5. 앱 보호자 메뉴 또는 js/reading-data.js 의 BOOK_SHEET_SCRIPT_URL 에 붙여넣기!
// ============================================================

const HEADERS = ["날짜", "주차", "책 제목", "내용", "소감", "별점", "기록ID"];

function getTargetSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("시트1") || ss.getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
  }
  return sheet;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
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
      let dateStr = "";
      if (r[0] instanceof Date) {
        dateStr = Utilities.formatDate(r[0], tz, "yyyy-MM-dd");
      } else {
        dateStr = String(r[0] || "").trim();
      }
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
    const action = body.action || "add";

    if (action === "delete" && body.id) {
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
    // 같은 기록ID가 이미 있으면 중복 추가 방지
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
}
