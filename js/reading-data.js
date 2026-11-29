// ============================================================
// 금주의 독서 — 구글 시트(geonu_book) 연동 설정
// ============================================================
// 보호자 메뉴에서 바로 열어 확인할 구글 시트 편집 주소
const BOOK_SHEET_EDIT_URL = "https://docs.google.com/spreadsheets/d/1j2yGftHE5oynDn35d-a36dvEk6zmN3KqCar_9Fn-GhA/edit";

// 웹에서 입력한 독서 기록을 구글 시트에 자동으로 쓰고 읽어오는 Apps Script 웹 앱 주소
// (geonu_book 시트 → 확장 프로그램 → Apps Script → 배포 후 나온 https://script.google.com/macros/s/.../exec 주소)
const BOOK_SHEET_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyW_VrSFmi2oP7OfXoKTj-EdNcun0BSa-4cZHyR_apEoUGtUAUnORwQ-JUa6tTEzueL/exec";

// 기본 주간 목표 권수
const DEFAULT_WEEKLY_BOOK_GOAL = 5;
