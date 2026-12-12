/**
 * `/api/ai-parse` 응답을 돈톡 `InterpretResult`로 안전하게 변환한다.
 * 서버가 없거나 타임아웃·파싱 실패 시 null을 반환해 규칙 엔진 결과를 그대로 쓴다.
 */
import type { Account, LedgerState } from './model';
import type { ParsedTransaction } from './ai-parser';
import { txTypeOfFlow } from './ai-parser';
import { findAccountMentions } from './account-aliases';
import type { BalanceUpdate, InterpretResult } from './ledger-commands';
import { toISODate } from './date-utils';
import { computeSummary } from './finance';
import { wonKo, wonShort } from './format';
import {
  ACCOUNT_CODE_META,
  isAccountCode,
  isKosisCode,
  isPaymentMethod,
  isTaxTag,
  type FlowType,
} from './taxonomy';

interface AiRawTx {
  date?: unknown;
  merchant_or_desc?: unknown;
  merchant?: unknown;
  amount?: unknown;
  flow_type?: unknown;
  account_code?: unknown;
  kosis_code?: unknown;
  payment_method?: unknown;
  owner_type?: unknown;
  tax_tag?: unknown;
  confidence?: unknown;
}

interface AiRawPayload {
  action?: unknown;
  account?: unknown;
  balance?: unknown;
  reply?: unknown;
  transactions?: unknown;
}

function defaultAccountForFlow(flow: FlowType, accounts: Account[]): string {
  if (flow === 'EXPENSE') {
    return accounts.find((a) => a.kind === 'credit')?.name ?? accounts[0]?.name ?? '국민카드';
  }
  return accounts.find((a) => a.kind === 'bank')?.name ?? accounts[0]?.name ?? '국민은행';
}

export function mapAiResponseToInterpretResult(
  payload: AiRawPayload,
  state: LedgerState,
  now: Date,
  /** 사용자가 쓴 문장 — 계좌 이름은 AI가 아니라 문장에서 먼저 찾는다. */
  text?: string,
): InterpretResult | null {
  if (!payload || typeof payload !== 'object') return null;

  if (payload.action === 'balance' && typeof payload.account === 'string') {
    const name = payload.account.trim();
    const target = Number(payload.balance);
    if (!name || !Number.isFinite(target) || target < 0) return null;

    const existing = state.accounts.find((a) => a.name === name);
    const created: Account | undefined = existing
      ? undefined
      : {
          id: `acc-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          kind: name.endsWith('카드') ? 'credit' : name === '현금' ? 'cash' : 'bank',
          opening: 0,
        };
    const account = existing ?? created!;
    let previous = account.opening;
    if (existing) {
      for (const tx of state.transactions) {
        if (tx.type === 'transfer') {
          if (tx.account === existing.name) previous -= tx.amount;
          if (tx.toAccount === existing.name) previous += tx.amount;
        } else if (tx.account === existing.name) {
          previous += tx.type === 'income' ? tx.amount : -tx.amount;
        }
      }
    }
    const opening = account.opening + (target - previous);
    const finalAcc: Account = { ...account, opening };
    const nextAccounts = existing
      ? state.accounts.map((a) => (a.id === existing.id ? finalAcc : a))
      : [...state.accounts, finalAcc];
    const nextState: LedgerState = { ...state, accounts: nextAccounts, updatedAt: now.toISOString() };
    const summary = computeSummary(nextState, now);

    const update: BalanceUpdate = {
      accountId: finalAcc.id,
      account: finalAcc.name,
      opening,
      previous,
      balance: target,
      ...(created ? { created: finalAcc } : {}),
    };
    const reply = created
      ? `${finalAcc.name} 계좌를 추가하고 잔고를 ${wonKo(target)}으로 맞췄어요. 이번 달 지출 ${wonShort(summary.monthExpense)}, 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`
      : `${finalAcc.name} 잔고를 ${wonKo(previous)}에서 ${wonKo(target)}으로 맞췄어요. 이번 달 지출 ${wonShort(summary.monthExpense)}, 쓸 수 있는 돈 ${wonShort(summary.available)}이에요.`;

    return {
      action: 'balance',
      items: [],
      reply,
      detail: [
        { label: created ? '새 계좌' : '계좌', value: finalAcc.name },
        { label: '잔고', value: created ? wonKo(target) : `${wonKo(previous)} → ${wonKo(target)}` },
        { label: 'AI', value: 'OmniRoute' },
      ],
      confidence: 0.92,
      engine: 'omniroute-ai',
      balances: [update],
      chips: ['지금 잔고 얼마야?'],
    };
  }

  if (Array.isArray(payload.transactions) && payload.transactions.length > 0) {
    const today = toISODate(now);
    const mentions = text ? findAccountMentions(text, state.accounts) : [];
    // 이체라고 말하지 않았는데 AI가 이체라고 하면 지출로 본다
    // ("삼성카드로 3만원 결제했어"가 통장 → ?? 이체로 빠져 통장 잔고를 깎지 않게).
    const transferCue = !text || /(이체|송금|옮겼|옮김|옮겨|이동|보냈|보내|카드값|카드대금|결제대금)/.test(text);
    const items: ParsedTransaction[] = [];
    for (const raw of payload.transactions as AiRawTx[]) {
      const amount = Math.round(Number(raw.amount));
      if (!Number.isFinite(amount) || amount <= 0) continue;
      let account_code = isAccountCode(raw.account_code) ? raw.account_code : 'EXP_LIVING_SHOP';
      let flow_type: FlowType = ['INCOME', 'EXPENSE', 'INVEST', 'TRANSFER'].includes(raw.flow_type as string)
        ? (raw.flow_type as FlowType)
        : ACCOUNT_CODE_META[account_code].flow;
      if (flow_type === 'TRANSFER' && !transferCue) {
        flow_type = 'EXPENSE';
        if (account_code === 'TRF_INTERNAL') account_code = 'EXP_LIVING_SHOP';
      }
      const meta = ACCOUNT_CODE_META[account_code];
      const date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : today;
      const merchant = String(raw.merchant_or_desc || raw.merchant || meta.category).trim().slice(0, 40);
      items.push({
        type: txTypeOfFlow(flow_type),
        amount,
        merchant,
        category: meta.category,
        // 문장에 나온 계좌(예: '삼성카드로')를 기본 계좌보다 먼저 믿는다.
        account:
          flow_type === 'TRANSFER'
            ? defaultAccountForFlow(flow_type, state.accounts)
            : (mentions[0]?.name ?? defaultAccountForFlow(flow_type, state.accounts)),
        date,
        flow_type,
        account_code,
        kosis_code: isKosisCode(raw.kosis_code) ? raw.kosis_code : meta.kosis,
        payment_method: isPaymentMethod(raw.payment_method) ? raw.payment_method : 'CREDIT_CARD',
        owner_type: raw.owner_type === 'BUSINESS' ? 'BUSINESS' : 'PERSONAL',
        tax_tag: isTaxTag(raw.tax_tag) ? raw.tax_tag : raw.tax_tag === null ? null : meta.tax ?? null,
        confidence: typeof raw.confidence === 'number' && raw.confidence >= 0 && raw.confidence <= 1 ? raw.confidence : 0.88,
      });
    }
    if (!items.length) return null;

    const first = items[0];
    const detail =
      items.length === 1
        ? [
            { label: '내용', value: first.merchant },
            { label: '금액', value: wonKo(first.amount) },
            { label: '분류', value: first.category },
            { label: 'AI', value: 'OmniRoute' },
          ]
        : [
            { label: '건수', value: `${items.length}건` },
            { label: '합계', value: wonKo(items.reduce((s, t) => s + t.amount, 0)) },
            { label: 'AI', value: 'OmniRoute' },
          ];
    const reply =
      items.length === 1
        ? `${first.merchant} ${wonKo(first.amount)}(${first.category}) 기록했어요.`
        : `${items.length}건(합계 ${wonKo(items.reduce((s, t) => s + t.amount, 0))}) 기록했어요.`;

    return {
      action: 'record',
      items,
      reply,
      detail,
      confidence: Math.min(...items.map((t) => t.confidence)),
      engine: 'omniroute-ai',
    };
  }

  if (payload.action === 'ask' && typeof payload.reply === 'string' && payload.reply.trim()) {
    return {
      action: 'ask',
      items: [],
      reply: payload.reply.trim(),
      detail: [{ label: 'AI', value: 'OmniRoute' }],
      confidence: 0.5,
      engine: 'omniroute-ai',
    };
  }

  return null;
}

export async function tryOmniAiParse(
  text: string,
  state: LedgerState,
  now: Date,
): Promise<InterpretResult | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch('/api/ai-parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        baseDate: toISODate(now),
        accounts: state.accounts.map((a) => a.name),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; result?: AiRawPayload };
    if (!data.ok || !data.result) return null;
    return mapAiResponseToInterpretResult(data.result, state, now, text);
  } catch {
    return null;
  }
}
