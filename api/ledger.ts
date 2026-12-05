/** Vercel 서버리스 진입점 — `/api/ledger`. */
import { headerValue, parseBody, sendJson, type ApiRequest, type VercelResponse } from './_lib/http.js';
import { handleLedger, ledgerDeps } from './_lib/ledger-handler.js';

export default async function handler(req: ApiRequest, res: VercelResponse): Promise<void> {
  const result = await handleLedger(
    {
      method: (req.method ?? 'GET').toUpperCase(),
      body: parseBody(req.body),
      cookie: headerValue(req.headers, 'cookie'),
    },
    ledgerDeps(),
  );
  sendJson(res, result);
}
