/** Vercel 서버리스 진입점 — `/api/auth`. */
import { authDeps, handleAuth } from './_lib/auth-handler';
import { headerValue, parseBody, sendJson, type ApiRequest, type VercelResponse } from './_lib/http';

export default async function handler(req: ApiRequest, res: VercelResponse): Promise<void> {
  const result = await handleAuth(
    {
      method: (req.method ?? 'GET').toUpperCase(),
      body: parseBody(req.body),
      cookie: headerValue(req.headers, 'cookie'),
    },
    authDeps(),
  );
  sendJson(res, result);
}
