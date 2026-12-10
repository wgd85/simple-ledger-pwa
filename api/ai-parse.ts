/**
 * POST /api/ai-parse — OmniRoute(omni.sysruna.com) 기반 돈톡 AI 파싱 Edge 엔드포인트
 *
 * Node 런타임은 Cloudflare TLS 지문 차단(403)을 받으므로 Vercel Edge 런타임에서 직접 호출한다.
 * OMNIROUTE_API_KEY가 없거나 업스트림이 실패하면 클라이언트는 무료 규칙 엔진으로 폴백한다.
 */
import { buildDonTokSystemPrompt } from '../lib/dontok-prompt';

export const config = { runtime: 'edge' };

const DEFAULT_BASE_URL = 'https://omni.sysruna.com/v1';
const DEFAULT_MODEL = 'combo/laya-auto';
/**
 * 게이트웨이는 보통 2초 안에 답하지만 꼬리 지연이 8~12초까지 늘어난다.
 * 화면 쪽(9초)이 먼저 포기하지 않도록 그보다 짧게 끊고, 시간 초과는 오류가 아니라
 * "규칙 엔진으로 넘어가라"는 200 응답으로 돌려준다(콘솔에 502가 남지 않는다).
 */
const TIMEOUT_MS = 8_500;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const json = (payload: unknown, status: number): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') {
    return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  const apiKey = (process.env.OMNIROUTE_API_KEY || '').trim();
  if (!apiKey) {
    return json({ ok: false, error: 'AI_NOT_CONFIGURED' }, 503);
  }

  let body: { text?: unknown; baseDate?: unknown; accounts?: unknown };
  try {
    body = (await req.json()) as { text?: unknown; baseDate?: unknown; accounts?: unknown };
  } catch {
    return json({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
  if (!text) {
    return json({ ok: false, error: 'TEXT_REQUIRED' }, 400);
  }

  const baseDate =
    typeof body.baseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.baseDate)
      ? body.baseDate
      : new Date().toISOString().slice(0, 10);

  const accounts = Array.isArray(body.accounts)
    ? body.accounts.filter((a): a is string => typeof a === 'string').slice(0, 20)
    : [];

  const systemPrompt = `${buildDonTokSystemPrompt(baseDate)}

# 추가 명령 규칙 (잔고 설정·질문 대응)
- 현재 등록 계좌: ${accounts.length ? accounts.join(', ') : '국민은행, 카카오뱅크, 현금, 국민카드, 신한카드'}
- 사용자가 특정 은행/카드/지갑의 현재 잔고(잔액)를 설정하려는 경우(예: "토스뱅크 잔고 50만원", "농협은행 잔고 0원", "카뱅에 120만원 있어"):
  {"action":"balance","account":"계좌명(표준 은행/카드명)","balance":숫자}
- 금액이나 의도가 불명확해 기록·잔고 설정이 불가능하면:
  {"action":"ask","reply":"친절하고 짧은 되묻기 한 문장"}
- 일반 거래 내역이면 기존 Schema대로 {"action":"record","transactions":[...]} 만 출력하십시오.`;

  const baseUrl = (process.env.OMNIROUTE_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = (process.env.OMNIROUTE_MODEL || DEFAULT_MODEL).trim();

  try {
    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 600,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `입력: ${text}` },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!upstream.ok) {
      return json({ ok: false, error: 'UPSTREAM_ERROR', status: upstream.status }, 502);
    }

    const data = (await upstream.json()) as {
      model?: string;
      choices?: { message?: { content?: string } }[];
    };
    const raw = data.choices?.[0]?.message?.content ?? '';
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) {
      // 모델이 JSON 대신 말문으로 답한 경우 — 화면은 규칙 엔진으로 폴백하면 되므로 200으로 알린다.
      return json({ ok: false, error: 'INVALID_AI_OUTPUT' }, 200);
    }

    const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
    return json({ ok: true, model: data.model ?? model, result: parsed }, 200);
  } catch (error) {
    const name = error instanceof Error ? error.name : 'UNKNOWN';
    // 시간 초과·네트워크 실패는 클라이언트가 규칙 엔진으로 폴백하면 되므로 200으로 알린다.
    const timedOut = name === 'TimeoutError' || name === 'AbortError';
    return json(
      { ok: false, error: timedOut ? 'AI_TIMEOUT' : 'UPSTREAM_UNREACHABLE', detail: name },
      timedOut ? 200 : 502,
    );
  }
}
