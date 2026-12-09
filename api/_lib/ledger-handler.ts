/**
 * `/api/ledger` 의 본체 — 로그인한 사용자의 장부 한 벌을 `__dontok_ledger_{id}__`
 * 특수 행에 읽고 쓴다. 세션 쿠키가 없으면 아무 데이터도 건드리지 않는다.
 */
import { fail, ok, serverError, type ApiResult } from './http.js';
import { readSession } from './session.js';
import { defaultStore, type Store } from './store.js';

export const MAX_LEDGER_BYTES = 1_500_000;

export type LedgerDeps = { store: Store; secret: string };

export type LedgerInput = { method: string; body: unknown; cookie: string };

type LedgerLike = { transactions: unknown[]; accounts: unknown[]; updatedAt?: string };

function asLedger(value: unknown): LedgerLike | null {
  if (!value || typeof value !== 'object') return null;
  const ledger = value as Record<string, unknown>;
  if (!Array.isArray(ledger.transactions) || !Array.isArray(ledger.accounts)) return null;
  return ledger as unknown as LedgerLike;
}

export async function handleLedger(input: { method: string; body: Record<string, unknown>; cookie: string }, deps: LedgerDeps): Promise<ApiResult> {
  const session = deps.secret ? readSession(input.cookie, deps.secret) : null;
  if (!session) return fail(401, 'login_required', '로그인하면 장부가 서버에 저장돼요.');

  try {
    // 서명이 맞아도 계정이 지워졌으면 세션은 무효다(삭제된 계정의 옛 쿠키로 장부를 만들지 못하게).
    const users = await deps.store.loadUsers();
    if (!users.some((user) => user.id === session.sub)) {
      return fail(401, 'login_required', '로그인 정보가 만료됐어요. 다시 로그인해 주세요.');
    }
    if (input.method === 'GET') {
      const record = await deps.store.readLedger(session.sub);
      return ok({ ledger: record?.ledger ?? null, updatedAt: record?.updatedAt ?? null });
    }

    if (input.method === 'PUT') {
      // 화면이 들고 있는 장부의 주인을 함께 받는다. 다른 탭에서 다른 계정으로 로그인하면
      // 쿠키는 바뀌었는데 이 탭의 장부는 앞사람 것이라, 그대로 쓰면 남의 장부를 덮어쓴다.
      const claimed = (input.body as Record<string, unknown> | undefined)?.userId;
      if (typeof claimed === 'string' && claimed && claimed !== session.sub) {
        return fail(409, 'user_mismatch', '로그인한 계정과 이 화면의 장부가 달라요. 새로고침해 주세요.');
      }
      const ledger = asLedger(input.body?.ledger);
      if (!ledger) return fail(400, 'invalid_ledger', '장부 형식을 읽지 못했어요.');
      const serialized = JSON.stringify(ledger);
      if (serialized.length > MAX_LEDGER_BYTES) {
        return fail(413, 'ledger_too_large', '장부가 너무 커서 저장하지 못했어요. 내보내기로 백업한 뒤 정리해 주세요.');
      }
      const updatedAt = new Date().toISOString();
      await deps.store.writeLedger(session.sub, ledger, updatedAt);
      return ok({ updatedAt });
    }

    return fail(405, 'method_not_allowed', '지원하지 않는 방식이에요.');
  } catch (error) {
    return serverError('ledger', error);
  }
}

export function ledgerDeps(overrides: Partial<LedgerDeps> = {}): LedgerDeps {
  return {
    store: overrides.store ?? defaultStore,
    secret: overrides.secret ?? (process.env.DONTOK_AUTH_SECRET ?? '').trim(),
  };
}
