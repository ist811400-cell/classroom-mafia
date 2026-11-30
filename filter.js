'use strict';
// 채팅·닉네임 필터
// 걸린 부분은 # 으로 바뀌어 보이지 않게 됩니다.
// 띄어쓰기·숫자·특수문자를 끼워 넣어도(예: 시1발, 엄 마) 걸러집니다.
// 단어를 더 막고 싶으면 아래 목록에 추가하세요. (선생님 화면의 "추가 금지어"로도 방마다 추가할 수 있어요)

const CATEGORIES = {
  // 욕설·비하
  profanity: [
    '시발', '씨발', '씨바', '시바', '씨빨', '시빨', '쓰발', '쉬발', '슈발', '씹', '십새', '십세', '싑',
    'ㅅㅂ', 'ㅆㅂ', 'ㅅㅃ', 'ㅆㅃ', 'ㅄ', 'ㅂㅅ', 'ㅈㄴ', 'ㅈㄹ', 'ㅁㅊ', 'ㄲㅈ', 'ㅗ', 'ㅅㄲ', 'ㄷㅊ',
    '병신', '븅신', '빙신', '병쉰', '좆', '존나', '졸라', '존니', '존내', '개새', '새끼', '쌔끼', '새기', '섀끼',
    '미친놈', '미친년', '미친새', '미친', '지랄', '닥쳐', '꺼져', '엿먹', '염병', '썅', '쌍년', '쌍놈',
    '년아', '놈아', '걸레', '등신', '찐따', '한남', '한녀', '틀딱', '급식충', '맘충', '뒤져', '뒤질', '디져', '자살',
    'fuck', 'fck', 'shit', 'bitch', 'asshole', 'bastard', 'nigger', 'nigga', 'cunt', 'retard', 'stfu', 'wtf',
  ],
  // 부모님 언급 (패드립)
  parents: [
    '엄마', '아빠', '엄빠', '어머니', '아버지', '어무이', '아부지', '부모', '애미', '애비', '에미', '에비', '느금', '느그',
    '니미', '니애', '니엄', '니아', '너희엄', '너희아', '너네엄', '너네아', '모친', '부친', '엄니', '맘마', 'ㄴㄱㅁ', 'ㅇㅁ',
    'mom', 'mother', 'dad', 'father', 'yourmom', 'urmom',
  ],
  // 성적인 말
  sexual: [
    '섹스', '쎅스', '섹시', '섹', '야동', '야사', '야설', '야한', '자위', '딸딸', '보지', '자지', '잠지', '고추만', '꼬추',
    '젖', '찌찌', '가슴만', '엉덩이만', '성기', '성교', '강간', '성폭', '추행', '변태', '몸매', '팬티', '브라자', '브래지어', '옷벗',
    '알몸', '나체', '야해', '19금', '69', 'ㅅㅅ', 'ㅈㅇ', 'sex', 'sexy', 'porn', 'boob', 'nude', 'naked', 'dick', 'pussy', 'penis',
  ],
};

function normalizeWord(w) {
  return [...String(w).toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c)).join('');
}

const BASE = Object.values(CATEGORIES).flat().map(normalizeWord).filter(Boolean);

// 비교용 문자열: 글자는 남기고, 숫자는 (숫자로 된 금지어가 아니면) 무시
function isComparable(c) {
  return /\p{L}/u.test(c);
}

/**
 * 금지어 부분을 #으로 바꾼 문자열을 돌려줍니다.
 * @param {string} text
 * @param {string[]} extraWords 방마다 선생님이 추가한 금지어
 */
function cleanText(text, extraWords = []) {
  const chars = [...String(text)];
  const mask = new Array(chars.length).fill(false);
  const words = BASE.concat(extraWords.map(normalizeWord).filter(Boolean));

  // 1) 글자만 이어 붙여 비교 (띄어쓰기·숫자·기호 끼워 넣기 방지)
  const letterIdx = [];
  const letters = [];
  chars.forEach((c, i) => {
    if (isComparable(c)) {
      letters.push(c.toLowerCase());
      letterIdx.push(i);
    }
  });
  // 2) 글자+숫자로 비교 (19금, 69 같은 숫자가 든 단어)
  const alnumIdx = [];
  const alnum = [];
  chars.forEach((c, i) => {
    if (/[\p{L}\p{N}]/u.test(c)) {
      alnum.push(c.toLowerCase());
      alnumIdx.push(i);
    }
  });

  for (const w of words) {
    const wc = [...w];
    const hasDigit = wc.some((c) => /\p{N}/u.test(c));
    const [arr, idx] = hasDigit ? [alnum, alnumIdx] : [letters, letterIdx];
    for (let i = 0; i <= arr.length - wc.length; i++) {
      let hit = true;
      for (let j = 0; j < wc.length; j++) {
        if (arr[i + j] !== wc[j]) {
          hit = false;
          break;
        }
      }
      if (!hit) continue;
      // 숫자 금지어(69 등)는 더 긴 숫자의 일부(1690 등)면 넘어감
      if (hasDigit && (/\p{N}/u.test(arr[i - 1] || '') || /\p{N}/u.test(arr[i + wc.length] || ''))) continue;
      const from = idx[i];
      const to = idx[i + wc.length - 1];
      for (let k = from; k <= to; k++) mask[k] = true;
    }
  }
  return chars.map((c, i) => (mask[i] && !/\s/.test(c) ? '#' : c)).join('');
}

function hasBadWord(text, extraWords = []) {
  return cleanText(text, extraWords) !== String(text);
}

module.exports = { cleanText, hasBadWord, CATEGORIES };
