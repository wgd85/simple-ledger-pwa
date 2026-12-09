/**
 * 정체성(게스트 / 로그인 사용자)별 장부 분리 규칙.
 *
 * 화면과 저장소가 "지금 누구의 장부를 들고 있는지"를 한 곳에서 정하게 해,
 * 게스트 체험 → 사용자 A → 로그아웃 → 사용자 B 로 이어지는 흐름에서
 * 앞사람의 장부가 다음 화면이나 다음 계정의 서버 장부로 새지 않게 한다.
 *
 * 규칙
 * - 게스트: 이 기기의 게스트 칸(`simple-ledger-v1:guest`)만 읽고 쓴다. 서버를 부르지 않는다.
 * - 로그인: 그 사용자의 칸(`simple-ledger-v1:user:{id}`)만 읽고, 서버 장부가 기준이다.
 *   서버에 장부가 없거나 이 기기 사본이 더 최신이면 그 사본을 올린다.
 * - 로그아웃: 메모리·화면의 사용자 장부를 즉시 버리고 게스트 칸으로 돌아간다.
 */
import { createEmptyState, type LedgerState } from './model';

export type LedgerSource = 'remote' | 'cache' | 'empty';

export type LoginReconcile = {
  state: LedgerState;
  source: LedgerSource;
  /** 이 기기 사본을 서버로 올려야 하는지 */
  push: boolean;
};

/** 사용자가 직접 만든 기록이 있는지(샘플만 있는 장부는 빈 장부로 본다). */
export function hasOwnRecords(state: LedgerState | null): boolean {
  if (!state) return false;
  if (state.transactions.some((tx) => tx.source !== 'sample')) return true;
  return state.fixed.length > 0;
}

function withoutSamples(state: LedgerState): LedgerState {
  return { ...state, transactions: state.transactions.filter((tx) => tx.source !== 'sample') };
}

/**
 * 로그인 직후 한 번 — 서버 장부와 이 기기의 그 사용자 사본 중 무엇을 화면에 올릴지 정한다.
 * 다른 사용자·게스트의 기록은 인자로 들어오지 않는다(호출하는 쪽이 그 사용자 칸만 읽는다).
 *
 * `cache` 는 **이 기기에 실제로 저장돼 있던 장부**만 넣는다. 저장된 것이 없을 때 빈 장부를
 * 만들어 넣으면 그 빈 장부의 updatedAt 이 방금 시각이라 서버 장부를 덮어쓴다(2026-12-09 확인).
 */
export function reconcileLoginLedger(
  remote: LedgerState | null,
  cache: LedgerState | null,
  now = new Date(),
): LoginReconcile {
  // 이 기기 사본에 사용자가 넣은 기록이 있고 서버보다 최신이면(오프라인에서 남긴 기록)
  // 그 사본을 살리고 서버에 올린다. 빈 사본은 절대 서버 장부를 이기지 못한다.
  if (remote && cache && hasOwnRecords(cache) && cache.updatedAt > remote.updatedAt) {
    return { state: cache, source: 'cache', push: true };
  }
  if (remote) {
    return { state: remote, source: 'remote', push: false };
  }

  const own = cache ? withoutSamples(cache) : null;
  if (own && hasOwnRecords(own)) {
    return { state: own, source: 'cache', push: true };
  }

  // 서버에도 이 기기에도 이 계정의 기록이 없다 — 빈 장부로 시작한다.
  return { state: createEmptyState(now), source: 'empty', push: true };
}
