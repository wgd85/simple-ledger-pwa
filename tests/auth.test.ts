import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuth,
  createCloudSync,
  isAuthConfigured,
  parseAuthRedirect,
  sessionFromTokenResponse,
  SupabaseAuthAdapter,
  SupabaseLedgerCloud,
} from '../lib/supabase-auth';
import { createEmptyState } from '../lib/model';
import { adConfig, hasRealAd } from '../lib/ads';
import { CONTACT_EMAIL, LEGAL_DOCS } from '../lib/legal';

const NOW = new Date(2026, 11, 5, 10, 0, 0);
const TOKEN = {
  access_token: 'tok-123',
  refresh_token: 'ref-123',
  expires_in: 3600,
  user: { id: 'user-1', email: 'master@example.com' },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Supabase 이메일 인증 어댑터', () => {
  it('키가 없으면 configured=false 이고 네트워크를 부르지 않는다', async () => {
    const auth = createAuth({});
    expect(auth).toBeNull();
    expect(isAuthConfigured({})).toBe(false);
    expect(isAuthConfigured({ url: 'https://x.supabase.co', anonKey: 'anon' })).toBe(true);
    expect(createCloudSync(null)).toBeNull();
  });

  it('토큰 응답을 세션으로 바꾼다', () => {
    const session = sessionFromTokenResponse(TOKEN);
    expect(session).toMatchObject({ access_token: 'tok-123', user: { id: 'user-1', email: 'master@example.com' } });
    expect(session!.expires_at).toBeGreaterThan(Date.now());
    expect(sessionFromTokenResponse({ access_token: 'x' })).toBeNull();
  });

  it('매직링크 리디렉션 해시를 읽는다', () => {
    const session = parseAuthRedirect('#access_token=abc&refresh_token=def&expires_in=3600&user_id=u-9');
    expect(session).toMatchObject({ access_token: 'abc', refresh_token: 'def', user: { id: 'u-9' } });
    // 최신 GoTrue는 해시에 user_id를 넣지 않을 수 있다 — 토큰으로 /auth/v1/user를 조회한다.
    const noUserId = parseAuthRedirect('#access_token=abc&expires_at=2000000000&expires_in=3600');
    expect(noUserId?.user.id).toBe('');
    expect(noUserId?.expires_at).toBe(2000000000 * 1000);
    expect(parseAuthRedirect('')).toBeNull();
    expect(parseAuthRedirect('#foo=bar')).toBeNull();
  });

  it('OTP 요청·코드 확인·비밀번호 오류 메시지를 처리한다', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/auth/v1/otp')) return new Response('{}', { status: 200 });
      if (url.includes('/auth/v1/verify')) {
        return new Response(JSON.stringify(TOKEN), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('grant_type=password')) {
        return new Response(JSON.stringify({ msg: 'Invalid login credentials' }), { status: 400 });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const auth = new SupabaseAuthAdapter('https://proj.supabase.co', 'anon-key');
    const otp = await auth.requestOtp('master@example.com');
    expect(otp.ok).toBe(true);
    expect(otp.message).toContain('메일');

    const verified = await auth.verifyOtp('master@example.com', '123456');
    expect(verified.ok).toBe(true);
    expect(verified.session?.access_token).toBe('tok-123');

    const bad = await auth.signInWithPassword('master@example.com', 'wrong');
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain('비밀번호');

    const calls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(calls.some((url) => url.endsWith('/auth/v1/otp'))).toBe(true);
    expect(calls.some((url) => url.endsWith('/auth/v1/verify'))).toBe(true);
    expect(calls.some((url) => url.includes('grant_type=password'))).toBe(true);
  });

  it('이메일 사용자 장부를 클라우드에 올리고 내려받는다', async () => {
    const state = createEmptyState(NOW);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(null, { status: 201 });
      return new Response(JSON.stringify([{ data: state }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const session = sessionFromTokenResponse(TOKEN)!;
    const cloud = new SupabaseLedgerCloud('https://proj.supabase.co', 'anon-key', session);
    const pushed = await cloud.push(state);
    expect(pushed.ok).toBe(true);
    const pulled = await cloud.pull();
    expect(pulled?.transactions.length).toBe(state.transactions.length);
    expect(pulled?.version).toBe(2);

    const authHeader = (fetchMock.mock.calls[0][1]?.headers ?? {}) as Record<string, string>;
    expect(authHeader.Authorization).toBe('Bearer tok-123');
  });
});

describe('광고 슬롯 설정', () => {
  it('환경변수가 없으면 placeholder', () => {
    const config = adConfig({});
    expect(config.provider).toBe('none');
    expect(hasRealAd(config)).toBe(false);
  });

  it('AdSense / AdFit 설정을 읽는다', () => {
    const adsense = adConfig({ VITE_ADSENSE_CLIENT: 'ca-pub-123', VITE_ADSENSE_SLOT: '456' });
    expect(adsense).toMatchObject({ provider: 'adsense', adsenseClient: 'ca-pub-123', adsenseSlot: '456' });
    const adfit = adConfig({ VITE_ADFIT_UNIT: 'DAN-xyz' });
    expect(adfit).toMatchObject({ provider: 'adfit', adfitUnit: 'DAN-xyz' });
    expect(hasRealAd(adfit)).toBe(true);
  });
});

describe('약관·개인정보처리방침', () => {
  it('개인정보·약관·문의 3개 문서가 있다', () => {
    expect(LEGAL_DOCS.map((doc) => doc.id)).toEqual(['privacy', 'terms', 'contact']);
    for (const doc of LEGAL_DOCS) {
      expect(doc.title.length).toBeGreaterThan(0);
      expect(doc.sections.length).toBeGreaterThan(2);
    }
  });

  it('개인정보처리방침이 저장·광고·문의를 설명한다', () => {
    const privacy = LEGAL_DOCS.find((doc) => doc.id === 'privacy')!;
    const text = privacy.sections.flatMap((section) => section.body).join(' ');
    expect(text).toContain('localStorage');
    expect(text).toContain('Supabase');
    expect(text).toContain('AdSense');
    expect(text).toContain(CONTACT_EMAIL);
  });
});
