// ============================================================
// 구글 시트 자동 연동 주소 (선택)
// 여기에 한 번만 넣어 GitHub에 올리면 아이 태블릿·휴대폰 모두 자동 연결됩니다.
//
// [만드는 법]
// 1. 구글 시트에 열 제목을 "주차 | 영어 | 뜻 | 예문" 으로 적고 단어를 입력합니다. (예문은 비워도 됨)
// 2. 파일 → 공유 → 웹에 게시 → "쉼표로 구분된 값(.csv)" 선택 후 게시 → 링크 복사
// 3. 아래 따옴표 안에 붙여넣고 저장하세요.
// ============================================================
const GOOGLE_SHEET_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQPZKPyc7VSRAWmcAkspxLpLFSZZybNDZ7ljRFfLaqU8CshjDt-XUXg9i9w_40rjt6xGVPiOdzF1qNZ/pub?output=csv";
// 보호자 메뉴에서 바로 열어 단어를 입력할 구글 시트 편집 주소
const GOOGLE_SHEET_EDIT_URL = "https://docs.google.com/spreadsheets/d/1a0YRQqElhWr8Et2u0QLIam5M3bjd-KrCQIr7XTXPMnM/edit";

// 주간 영어 단어·숙어 기본 데이터 (방식 3: 이 파일에 주차를 직접 추가·수정할 수 있어요)
// 앱 안의 [보호자 메뉴]에서 직접 입력하거나 공유 링크로 받은 주차도 함께 표시됩니다.
//
// 한 항목 형식:
//   ["영어 단어 또는 숙어", "한국어 뜻", "예문 (선택)", "word 또는 idiom (선택, 생략 시 띄어쓰기로 자동 구분)"]
//
// 새 주차를 추가할 때는 배열 맨 위나 아래에 아래 형식으로 블록을 추가하세요.

const BUILTIN_ENGLISH_WEEKS = [
  {
    id: "builtin-sample-1",
    title: "샘플 1주차 · 기본 단어와 숙어",
    words: [
      ["apple", "사과", "I eat an apple every morning."],
      ["friend", "친구", "She is my best friend."],
      ["excited", "신난, 들뜬", "I am excited about the school trip."],
      ["weather", "날씨", "The weather is sunny today."],
      ["library", "도서관", "We read books at the library."],
      ["wake up", "잠에서 깨다, 일어나다", "I wake up at seven o'clock."],
      ["give up", "포기하다", "Do not give up! You can do it."],
      ["look for", "~을 찾다", "I am looking for my pencil."],
      ["take care", "조심하다, 잘 지내다", "Take care of your little brother."],
      ["good job", "잘했어", "Good job on your homework!"],
    ],
  },
];
