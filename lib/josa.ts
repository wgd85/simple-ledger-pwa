/**
 * 한국어 조사 자동 선택.
 *
 * 화면 문장에 값이 들어갈 때 조사가 받침에 맞는지 계산한다.
 * ("생활·쇼핑" + 로 → "생활·쇼핑으로", "외식·카페" + 로 → "외식·카페로")
 */

export type JosaKind = '로' | '을' | '은' | '이' | '와';

/** 한글 자모 기준 종성(받침) 인덱스. 0은 받침 없음. */
const JONG_NONE = 0;
const JONG_RIEUL = 8;

/** 숫자로 끝날 때의 읽는 소리 (0 영 · 1 일 · 2 이 …) */
const DIGIT_JONG: Record<string, number> = {
  '0': 21, // 영
  '1': 8, // 일
  '2': 0, // 이
  '3': 16, // 삼
  '4': 0, // 사
  '5': 0, // 오
  '6': 1, // 육
  '7': 8, // 칠
  '8': 8, // 팔
  '9': 0, // 구
};

/**
 * 마지막 글자의 종성 인덱스를 구한다.
 * 한글·숫자는 정확히, 영문은 대부분 모음으로 끝나는 읽기(에프·티·유)라 받침 없음으로 본다.
 */
function lastJong(word: string): number {
  const trimmed = word.replace(/[\s)\]}>"'’”·]+$/u, '');
  const ch = [...trimmed].pop();
  if (!ch) return JONG_NONE;

  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0xac00 && code <= 0xd7a3) {
    return (code - 0xac00) % 28;
  }
  if (/[0-9]/.test(ch)) return DIGIT_JONG[ch] ?? JONG_NONE;
  // 영문·기호는 받침 없는 소리로 끝나는 경우가 대부분이다. (ETF·KT·CU …)
  return JONG_NONE;
}

/** 낱말 뒤에 붙일 조사를 고른다. */
export function josa(word: string, kind: JosaKind): string {
  const jong = lastJong(word);
  switch (kind) {
    case '로':
      // 받침이 있고 ㄹ이 아니면 '으로' ("쇼핑으로", "적금으로"), 나머지는 '로' ("카페로", "1로")
      return jong !== JONG_NONE && jong !== JONG_RIEUL ? '으로' : '로';
    case '을':
      return jong !== JONG_NONE ? '을' : '를';
    case '은':
      return jong !== JONG_NONE ? '은' : '는';
    case '이':
      return jong !== JONG_NONE ? '이' : '가';
    case '와':
      return jong !== JONG_NONE ? '과' : '와';
    default:
      return '';
  }
}

/** 낱말 + 조사 */
export function withJosa(word: string, kind: JosaKind): string {
  return `${word}${josa(word, kind)}`;
}
