import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://api.real-debrid.com/rest/1.0";

// Error codes from the public API docs (api.real-debrid.com):
// 8 bad token, 9 permission denied, 14 account locked, 15 account not activated → invalid account.
// 16 unsupported, 17 maintenance, 18 host limit, 19 host down, 20 premium-only, 23 host traffic → host unavailable.
/// Quota sticks until a manual recheck, so 36 (fair usage, temporary) stays a plain error like 24 / 35.
const CODES: ErrorCodes<number> = {
  invalid: [8, 9, 14, 15],
  hostDown: [16, 17, 18, 19, 20, 23],
  quota: [],
};

interface ApiError {
  error?: string;
  error_code?: number;
}

/** Throws the mapped error for a failed call; returns the parsed body otherwise. */
function check<T>(resp: HttpResponse): T {
  const body = parseJson<T & ApiError>(resp.text);
  const code = body?.error_code;
  if (resp.status < 400 && body && code === undefined) {
    return body;
  }
  const msg = `real-debrid: ${body?.error ?? `HTTP ${resp.status}`}${code === undefined ? "" : ` (${code})`}`;
  // A bare 401 is a bad token too.
  throw apiError(CODES, code ?? (resp.status === 401 ? 8 : undefined), msg);
}

export default defineMultihostPlugin({
  manifest: {
    id: "realdebrid",
    name: "Real-Debrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the private API token (real-debrid.com/apitoken).
  // shortcut: API token only; add the OAuth device-code flow if users ask for password login.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = check<{ type?: string; expiration?: string }>(
        await apiFetch(ctx, `${API}/user`, account.password),
      );
      const hosts = check<string[]>(await apiFetch(ctx, `${API}/hosts/domains`, account.password));
      const expiresAt = info.expiration ? Date.parse(info.expiration) : Number.NaN;
      return {
        valid: true,
        premium: info.type === "premium",
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
        hosts,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const resp = await apiFetch(
      ctx,
      `${API}/unrestrict/link`,
      account.password,
      form({ link: url }),
    );
    const data = check<{ download?: string; filename?: string }>(resp);
    if (!data.download) {
      throw new Error("real-debrid: no download link in response");
    }
    return { url: data.download, filename: data.filename };
  },
});
