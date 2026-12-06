import { describe, expect, it } from 'vitest';
import { josa, withJosa } from '../lib/josa';

describe('한국어 조사 선택', () => {
  it('받침이 있으면 로 → 으로, 없으면 로', () => {
    expect(josa('생활·쇼핑', '로')).toBe('으로');
    expect(josa('교통·차량', '로')).toBe('으로');
    expect(josa('예·적금', '로')).toBe('으로');
    expect(josa('문화·교육·여행', '로')).toBe('으로');
    expect(josa('외식·카페', '로')).toBe('로');
    expect(josa('주식·ETF', '로')).toBe('로');
  });

  it('ㄹ 받침은 으로가 아니라 로를 쓴다', () => {
    expect(josa('서울', '로')).toBe('로');
    expect(josa('현금', '로')).toBe('으로');
    expect(josa('월급', '로')).toBe('으로');
  });

  it('숫자는 읽는 소리로 판단한다', () => {
    expect(josa('1', '로')).toBe('로'); // 일
    expect(josa('0', '로')).toBe('으로'); // 영
    expect(josa('3', '로')).toBe('으로'); // 삼
    expect(josa('6,000원', '로')).toBe('으로');
  });

  it('을·은·이·와도 받침을 따른다', () => {
    expect(josa('커피', '을')).toBe('를');
    expect(josa('월급', '을')).toBe('을');
    expect(josa('넷플릭스', '은')).toBe('는');
    expect(josa('관리비', '은')).toBe('는');
    expect(josa('월급', '은')).toBe('은');
    expect(josa('책', '이')).toBe('이');
    expect(josa('커피', '이')).toBe('가');
    expect(josa('영화', '와')).toBe('와');
    expect(josa('밀크티', '와')).toBe('와');
    expect(josa('게임', '와')).toBe('과');
  });

  it('낱말 뒤에 그대로 붙는다', () => {
    expect(withJosa('생활·쇼핑', '로')).toBe('생활·쇼핑으로');
    expect(withJosa('외식·카페', '로')).toBe('외식·카페로');
    expect(withJosa('넷플릭스', '은')).toBe('넷플릭스는');
  });
});
