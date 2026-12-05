/**
 * Vercel 함수 입출력 최소 어댑터.
 * 런타임 타입(@vercel/node)에 기대지 않고, 테스트에서 흉내 낼 수 있는 작은 형태만 쓴다.
 */

export type ApiRequest = {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
};

export type VercelResponse = {
  statusCode: number;
  setHeader(name: string, value: string | string[]): unknown;
  end(body?: string): unknown;
};

export type ApiResult = {
  status: number;
  body: unknown;
  /** Set-Cookie 로 나갈 값들 (0~n개) */
  cookies?: string[];
};

export function headerValue(headers: ApiRequest['headers'], name: string): string {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() !== wanted) continue;
    if (Array.isArray(value)) return value.join(', ');
    return value ?? '';
  }
  return '';
}

export function readCookie(cookieHeader: string, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (key !== name) continue;
    return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}

/** Vercel 은 JSON 본문을 객체로 주지만, 테스트·다른 런타임에서는 문자열일 수 있다. */
export function parseBody(body: unknown): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (Buffer.isBuffer(body)) return parseBody(body.toString('utf8'));
  if (typeof body === 'object') return body as Record<string, unknown>;
  return {};
}

export function sendJson(res: VercelResponse, result: ApiResult): void {
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (result.cookies?.length) res.setHeader('Set-Cookie', result.cookies);
  res.end(JSON.stringify(result.body));
}

export function ok(body: Record<string, unknown> = {}, cookies?: string[]): ApiResult {
  return { status: 200, body: { ok: true, ...body }, cookies };
}

export function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}): ApiResult {
  return { status, body: { ok: false, code, message, ...extra } };
}

/** 오류 메시지를 그대로 클라이언트에 보내지 않도록, 서버 로그만 남기고 일반 문구로 응답한다. */
export function serverError(scope: string, error: unknown): ApiResult {
  console.error(`[dontok/${scope}]`, error instanceof Error ? error.message : error);
  return fail(500, 'server_error', '서버에서 처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
}
