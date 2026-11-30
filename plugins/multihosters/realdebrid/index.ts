import {
  accountError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
  hostUnavailableError,
} from "../../sdk/index.ts";

const API = "https://api.real-debrid.com/rest/1.0";

// Error codes from the public API docs (api.real-debrid.com):
// 8 bad token, 9 permission denied, 14 account locked, 15 account not activated → invalid account.
// 16 unsupported, 17 maintenance, 18 host limit, 19 host down, 20 premium-only, 23 host traffic → host unavailable.
// 36 fair usage limit (account-wide) → quota. Anything else (24 file unavailable, 35 infringing…) → plain error.
const INVALID = new Set([8, 9, 14, 15]);
const HOST_DOWN = new Set([16, 17, 18, 19, 20, 23]);
const QUOTA = new Set([36]);

interface ApiError {
  error?: string;
  error_code?: number;
}

function parseJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/** Throws the mapped error for a failed call; returns the parsed body otherwise. */
function check<T>(resp: HttpResponse): T {
  const body = parseJson<T & ApiError>(resp.text);
  const code = body?.error_code;
  if (resp.status < 400 && body && code === undefined) {
    return body;
  }
  const msg = `real-debrid: ${body?.error ?? `HTTP ${resp.status}`}${code === undefined ? "" : ` (${code})`}`;
  if ((code !== undefined && INVALID.has(code)) || (code === undefined && resp.status === 401)) {
    throw accountError("invalid", msg);
  }
  if (code !== undefined && HOST_DOWN.has(code)) {
    throw hostUnavailableError(msg);
  }
  if (code !== undefined && QUOTA.has(code)) {
    throw accountError("quota", msg);
  }
  throw new Error(msg);
}

function api(ctx: HostContext, path: string, token: string, body?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
  }
  return ctx.http.fetch(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body,
  });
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
  async login(ctx, account) {
    const userResp = await api(ctx, "/user", account.password);
    const user = parseJson<ApiError>(userResp.text);
    if (userResp.status === 401 || user?.error_code === 8) {
      return { valid: false };
    }
    const info = check<{ type?: string; expiration?: string }>(userResp);
    const hosts = check<string[]>(await api(ctx, "/hosts/domains", account.password));
    const expiresAt = info.expiration ? Date.parse(info.expiration) : Number.NaN;
    return {
      valid: true,
      premium: info.type === "premium",
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
      hosts,
    };
  },

  async resolveDownload(ctx, url, account) {
    const resp = await api(
      ctx,
      "/unrestrict/link",
      account.password,
      `link=${encodeURIComponent(url)}`,
    );
    const data = check<{ download?: string; filename?: string }>(resp);
    if (!data.download) {
      throw new Error("real-debrid: no download link in response");
    }
    return { url: data.download, filename: data.filename };
  },
});
