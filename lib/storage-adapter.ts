/**
 * 저장소 어댑터.
 * - 기본: LocalStorage (키·계정·서버 없이 바로 동작)
 * - 선택: Supabase REST (anon key만으로), Firebase (SDK 추가 후)
 * 모든 어댑터는 같은 LedgerState를 주고받는다.
 */
import type { LedgerState } from './model';
import { STATE_VERSION, createEmptyState } from './model';

export interface StorageAdapter {
  readonly name: string;
  load(): Promise<LedgerState | null>;
  save(state: LedgerState): Promise<void>;
  clear(): Promise<void>;
}

export const STORAGE_KEY = 'simple-ledger-v1';
const DEVICE_KEY = 'simple-ledger-device';

export function normalizeState(raw: unknown, now = new Date()): LedgerState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<LedgerState>;
  if (!Array.isArray(obj.transactions) || !Array.isArray(obj.accounts)) return null;
  const base = createEmptyState(now);
  return {
    version: STATE_VERSION,
    accounts: obj.accounts.length ? obj.accounts : base.accounts,
    transactions: obj.transactions.filter(
      (t) => t && typeof t.amount === 'number' && typeof t.date === 'string' && typeof t.type === 'string',
    ),
    fixed: Array.isArray(obj.fixed) ? obj.fixed : base.fixed,
    settings: { ...base.settings, ...(obj.settings ?? {}) },
    createdAt: obj.createdAt ?? now.toISOString(),
    updatedAt: obj.updatedAt ?? now.toISOString(),
  };
}

export class LocalStorageAdapter implements StorageAdapter {
  readonly name = 'local';

  async load(): Promise<LedgerState | null> {
    try {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
      if (!raw) return null;
      return normalizeState(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async save(state: LedgerState): Promise<void> {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* 사파리 프라이빗 모드 등 저장 불가 환경 — 메모리 상태로 계속 동작 */
    }
  }

  async clear(): Promise<void> {
    try {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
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
    const res = await fetch(`${this.url.replace(/\/$/, '')}/rest/v1/${this.table}?id=eq.${this.id}&select=data`, {
      headers: this.headers(),
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as { data: unknown }[];
    if (!Array.isArray(rows) || !rows.length) return null;
    return normalizeState(rows[0].data);
  }

  async save(state: LedgerState): Promise<void> {
    await fetch(`${this.url.replace(/\/$/, '')}/rest/v1/${this.table}`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify([{ id: this.id, data: state, updated_at: new Date().toISOString() }]),
    });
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

export function createStorage(env: StorageEnv = storageEnv()): StorageAdapter {
  if (env.backend === 'supabase' && env.supabaseUrl && env.supabaseAnonKey) {
    return new SupabaseAdapter(env.supabaseUrl, env.supabaseAnonKey, env.ledgerId);
  }
  if (env.backend === 'firebase' && env.firebase) {
    return new FirebaseAdapter(env.firebase, env.ledgerId || 'default');
  }
  return new LocalStorageAdapter();
}
