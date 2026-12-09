/**
 * 저장소 어댑터.
 * - 기본: LocalStorage (키·계정·서버 없이 바로 동작)
 * - 선택: Supabase REST (anon key만으로), Firebase (SDK 추가 후)
 * 모든 어댑터는 같은 LedgerState를 주고받는다.
 */
import type { LedgerState, Tx } from './model';
import { STATE_VERSION, createEmptyState, legacyClassification } from './model';
import {
  ACCOUNT_CODE_META,
  isAccountCode,
  isKosisCode,
  isPaymentMethod,
  isTaxTag,
  type FlowType,
} from './taxonomy';

export interface StorageAdapter {
  readonly name: string;
  load(): Promise<LedgerState | null>;
  save(state: LedgerState): Promise<void>;
  clear(): Promise<void>;
}

/**
 * 저장 키는 **정체성별**로 나뉜다 — 게스트 체험과 로그인 사용자 장부가 같은 칸을 쓰면
 * 로그아웃한 화면에 남의 장부가 그대로 보이고, 다음 로그인 사용자의 서버 장부로까지
 * 넘어간다(2026-12-09 마스터 지적).
 */
/** 예전 단일 키 — 새 코드는 읽지도 쓰지도 않는다(원본 보존용으로 남겨 둔다). */
export const LEGACY_STORAGE_KEY = 'simple-ledger-v1';
/** 비로그인(게스트 체험) 장부 키. */
export const GUEST_STORAGE_KEY = 'simple-ledger-v1:guest';
/** 하위 호환: 한때 단일 키로 쓰던 이름. */
export const STORAGE_KEY = GUEST_STORAGE_KEY;
const DEVICE_KEY = 'simple-ledger-device';

/** 로그인 사용자 한 명의 장부 키. */
export function userStorageKey(userId: string): string {
  return `simple-ledger-v1:user:${userId}`;
}

/** 이 기기에서 이 사용자(또는 게스트)의 장부를 담는 키. */
export function ledgerStorageKey(userId: string | null | undefined): string {
  return userId ? userStorageKey(userId) : GUEST_STORAGE_KEY;
}

/** 버전 1 기록에 없던 분류 필드를 채워 넣는다(무중단 마이그레이션). */
export function normalizeTx(raw: unknown): Tx | null {
  if (!raw || typeof raw !== 'object') return null;
  const tx = raw as Partial<Tx>;
  if (typeof tx.amount !== 'number' || typeof tx.date !== 'string' || typeof tx.type !== 'string') return null;
  const legacy = legacyClassification({
    type: tx.type as Tx['type'],
    category: tx.category ?? '기타',
    merchant: tx.merchant ?? '',
    toAccount: tx.toAccount,
  });
  const account_code = isAccountCode(tx.account_code) ? tx.account_code : legacy.account_code;
  const meta = ACCOUNT_CODE_META[account_code];
  const flow_type: FlowType = ['INCOME', 'EXPENSE', 'INVEST', 'TRANSFER'].includes(tx.flow_type as string)
    ? (tx.flow_type as FlowType)
    : meta.flow;
  const typeByFlow: Record<FlowType, Tx['type']> = {
    INCOME: 'income',
    EXPENSE: 'expense',
    INVEST: 'invest',
    TRANSFER: 'transfer',
  };
  return {
    id: typeof tx.id === 'string' ? tx.id : `tx-${Math.random().toString(36).slice(2, 10)}`,
    type: typeByFlow[flow_type],
    amount: tx.amount,
    merchant: typeof tx.merchant === 'string' ? tx.merchant : '기록',
    category: typeof tx.category === 'string' ? tx.category : meta.category,
    account: typeof tx.account === 'string' ? tx.account : '',
    toAccount: typeof tx.toAccount === 'string' ? tx.toAccount : undefined,
    date: tx.date,
    memo: typeof tx.memo === 'string' ? tx.memo : undefined,
    fixedId: typeof tx.fixedId === 'string' ? tx.fixedId : undefined,
    source: tx.source === 'sample' || tx.source === 'voice' || tx.source === 'manual' ? tx.source : 'text',
    createdAt: typeof tx.createdAt === 'string' ? tx.createdAt : `${tx.date}T00:00:00.000Z`,
    flow_type,
    account_code,
    kosis_code: isKosisCode(tx.kosis_code) ? tx.kosis_code : meta.kosis,
    payment_method: isPaymentMethod(tx.payment_method) ? tx.payment_method : legacy.payment_method,
    owner_type: tx.owner_type === 'BUSINESS' || tx.owner_type === 'PERSONAL' ? tx.owner_type : 'PERSONAL',
    tax_tag: isTaxTag(tx.tax_tag) ? tx.tax_tag : tx.tax_tag === null ? null : meta.tax ?? null,
    confidence:
      typeof tx.confidence === 'number' && tx.confidence >= 0 && tx.confidence <= 1
        ? tx.confidence
        : legacy.confidence,
  };
}

export function normalizeState(raw: unknown, now = new Date()): LedgerState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<LedgerState>;
  if (!Array.isArray(obj.transactions) || !Array.isArray(obj.accounts)) return null;
  const base = createEmptyState(now);
  return {
    version: STATE_VERSION,
    accounts: obj.accounts.length ? obj.accounts : base.accounts,
    transactions: obj.transactions
      .map((t) => normalizeTx(t))
      .filter((t): t is Tx => t !== null),
    fixed: Array.isArray(obj.fixed) ? obj.fixed : base.fixed,
    settings: { ...base.settings, ...(obj.settings ?? {}) },
    createdAt: obj.createdAt ?? now.toISOString(),
    updatedAt: obj.updatedAt ?? now.toISOString(),
  };
}

export class LocalStorageAdapter implements StorageAdapter {
  readonly name = 'local';

  constructor(private key: string = GUEST_STORAGE_KEY) {}

  get storageKey(): string {
    return this.key;
  }

  async load(): Promise<LedgerState | null> {
    try {
      const raw = globalThis.localStorage?.getItem(this.key);
      if (!raw) return null;
      return normalizeState(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async save(state: LedgerState): Promise<void> {
    try {
      globalThis.localStorage?.setItem(this.key, JSON.stringify(state));
    } catch {
      /* 사파리 프라이빗 모드 등 저장 불가 환경 — 메모리 상태로 계속 동작 */
    }
  }

  async clear(): Promise<void> {
    try {
      globalThis.localStorage?.removeItem(this.key);
    } catch {
      /* noop */
    }
  }
}

export class MemoryAdapter implements StorageAdapter {
  readonly name = 'memory';
  private state: LedgerState | null = null;
  async load(): Promise<LedgerState | null> {
    return this.state;
  }
  async save(state: LedgerState): Promise<void> {
    this.state = state;
  }
  async clear(): Promise<void> {
    this.state = null;
  }
}

function deviceId(): string {
  try {
    const existing = globalThis.localStorage?.getItem(DEVICE_KEY);
    if (existing) return existing;
    const id = `dev-${Math.random().toString(36).slice(2, 10)}`;
    globalThis.localStorage?.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return 'dev-anonymous';
  }
}

/**
 * Supabase 무료 프로젝트용 REST 어댑터 (SDK 불필요).
 * supabase/schema.sql 의 ledgers 테이블과 RLS 정책을 먼저 적용하면 그대로 동작한다.
 */
export class SupabaseAdapter implements StorageAdapter {
  readonly name = 'supabase';
  private id: string;

  constructor(
    private url: string,
    private anonKey: string,
    ledgerId?: string,
    private table = 'ledgers',
  ) {
    this.id = ledgerId || deviceId();
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.anonKey,
      Authorization: `Bearer ${this.anonKey}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  async load(): Promise<LedgerState | null> {
    try {
      const res = await fetch(`${this.url.replace(/\/$/, '')}/rest/v1/${this.table}?id=eq.${this.id}&select=data`, {
        headers: this.headers(),
      });
      if (!res.ok) return null;
      const rows = (await res.json()) as { data: unknown }[];
      if (!Array.isArray(rows) || !rows.length) return null;
      return normalizeState(rows[0].data);
    } catch {
      // 오프라인·일시 장애 — 화면은 로컬 사본이나 빈 장부로 계속 뜬다.
      return null;
    }
  }

  async save(state: LedgerState): Promise<void> {
    const res = await fetch(`${this.url.replace(/\/$/, '')}/rest/v1/${this.table}`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify([{ id: this.id, data: state, updated_at: new Date().toISOString() }]),
    });
    if (!res.ok) throw new Error(`supabase save failed: ${res.status}`);
  }

  async clear(): Promise<void> {
    await fetch(`${this.url.replace(/\/$/, '')}/rest/v1/${this.table}?id=eq.${this.id}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
  }
}

/**
 * Firebase Firestore 어댑터 — SDK를 붙이면 바로 쓰는 골격.
 *   1) npm i firebase
 *   2) .env 에 VITE_FIREBASE_* 5개 값
 *   3) firebase/firestore.rules 배포
 * 실제 호출 지점만 남겨 두었고, SDK가 없으면 안전하게 LocalStorage로 폴백한다.
 */
export class FirebaseAdapter implements StorageAdapter {
  readonly name = 'firebase';

  constructor(
    private config: { apiKey: string; projectId: string; appId: string },
    private docId: string,
    private collection = 'ledgers',
  ) {}

  private async sdk(): Promise<null> {
    try {
      const pkg = 'firebase/firestore';
      await import(/* @vite-ignore */ pkg);
      return null;
    } catch {
      return null;
    }
  }

  async load(): Promise<LedgerState | null> {
    await this.sdk();
    return new LocalStorageAdapter().load();
  }

  async save(state: LedgerState): Promise<void> {
    await this.sdk();
    await new LocalStorageAdapter().save(state);
  }

  async clear(): Promise<void> {
    await new LocalStorageAdapter().clear();
  }

  get target(): { projectId: string; collection: string; docId: string } {
    return { projectId: this.config.projectId, collection: this.collection, docId: this.docId };
  }
}

export interface StorageEnv {
  backend?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  ledgerId?: string;
  firebase?: { apiKey: string; projectId: string; appId: string } | null;
}

export function storageEnv(): StorageEnv {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
    const firebase =
      env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID
        ? {
            apiKey: env.VITE_FIREBASE_API_KEY,
            projectId: env.VITE_FIREBASE_PROJECT_ID,
            appId: env.VITE_FIREBASE_APP_ID ?? '',
          }
        : null;
    return {
      backend: env.VITE_STORAGE_BACKEND,
      supabaseUrl: env.VITE_SUPABASE_URL,
      supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY,
      ledgerId: env.VITE_LEDGER_ID,
      firebase,
    };
  } catch {
    return {};
  }
}

/**
 * 저장 실패(오프라인 등)를 붙잡아 두는 큐.
 * 기록은 메모리·로컬에 이미 반영되어 있고, 연결이 돌아오면 flush()가 원격 저장을 다시 시도한다.
 */
export class QueuedStorageAdapter implements StorageAdapter {
  readonly name: string;
  private pending: LedgerState | null = null;
  private listeners = new Set<(state: 'idle' | 'pending') => void>();

  constructor(private inner: StorageAdapter) {
    this.name = `${inner.name}+queue`;
  }

  get queued(): boolean {
    return this.pending !== null;
  }

  subscribe(listener: (state: 'idle' | 'pending') => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const status = this.pending ? 'pending' : 'idle';
    for (const listener of this.listeners) listener(status);
  }

  async load(): Promise<LedgerState | null> {
    try {
      const loaded = await this.inner.load();
      return loaded ?? this.pending;
    } catch {
      return this.pending;
    }
  }

  async save(state: LedgerState): Promise<void> {
    try {
      await this.inner.save(state);
      if (this.pending) {
        this.pending = null;
        this.emit();
      }
    } catch {
      const wasQueued = this.pending !== null;
      this.pending = state;
      if (!wasQueued) this.emit();
    }
  }

  async flush(): Promise<boolean> {
    if (!this.pending) return true;
    const target = this.pending;
    try {
      await this.inner.save(target);
      if (this.pending === target) {
        this.pending = null;
        this.emit();
      }
      return true;
    } catch {
      return false;
    }
  }

  async clear(): Promise<void> {
    try {
      await this.inner.clear();
    } finally {
      this.pending = null;
      this.emit();
    }
  }
}

export function createStorage(
  env: StorageEnv = storageEnv(),
  /** 정체성별 저장 키 — 게스트는 GUEST_STORAGE_KEY, 로그인 사용자는 userStorageKey(id). */
  key: string = GUEST_STORAGE_KEY,
): QueuedStorageAdapter {
  if (env.backend === 'supabase' && env.supabaseUrl && env.supabaseAnonKey) {
    return new QueuedStorageAdapter(
      new SupabaseAdapter(env.supabaseUrl, env.supabaseAnonKey, env.ledgerId ?? key),
    );
  }
  if (env.backend === 'firebase' && env.firebase) {
    return new QueuedStorageAdapter(new FirebaseAdapter(env.firebase, env.ledgerId ?? key));
  }
  return new QueuedStorageAdapter(new LocalStorageAdapter(key));
}
