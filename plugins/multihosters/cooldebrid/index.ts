import {
  apiError,
  apiFetch,
  type ErrorCodes,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://cooldebrid.com/api/v1";

// Codes from the service's API error table.
const CODES: ErrorCodes<string> = {
  invalid: [
    "AUTH_MISSING_TOKEN",
    "AUTH_BAD_TOKEN",
    "AUTH_TOKEN_REVOKED",
    "AUTH_USER_NOT_FOUND",
    "AUTH_USER_BANNED",
    "AUTH_NOT_PREMIUM",
  ],
  hostDown: ["HOST_NOT_SUPPORTED", "HOST_OFFLINE", "HOST_DAILY_LIMIT", "HOST_COUNT_LIMIT"],
  // DAILY_LINK_LIMIT / DAILY_BW_LIMIT are account-wide daily caps: waiting clears them, a recheck does not.
  quota: [],
};

interface Envelope<T> {
  status?: string;
  data?: T;
  error?: { code?: string; message?: string };
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<Envelope<T>>(resp.text);
  if (body?.status === "success" && body.data !== undefined) {
    return body.data;
  }
  const code = body?.error?.code;
  throw apiError(
    CODES,
    code,
    `cooldebrid: ${body?.error?.message ?? `HTTP ${resp.status}`}${code ? ` (${code})` : ""}`,
  );
}

interface HostEntry {
  host?: string;
  status?: string;
  premium_only?: boolean;
}

export default defineMultihostPlugin({
  manifest: {
    id: "cooldebrid",
    name: "CoolDebrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds the API key from cooldebrid.com/api.html.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = account.password;
      const user = check<{ premium_until?: number }>(await apiFetch(ctx, `${API}/user`, key));
      const { hosts } = check<{ hosts?: HostEntry[] }>(
        await apiFetch(ctx, `${API}/user/hosts`, key),
      );
      const until = (user.premium_until ?? 0) * 1000;
      const premium = until > Date.now();
      return {
        valid: true,
        premium,
        expiresAt: until > 0 ? until : undefined,
        hosts: [
          ...new Set(
            (hosts ?? []).flatMap((h) =>
              h.host && h.status?.toLowerCase() !== "offline" && (!h.premium_only || premium)
                ? [h.host.toLowerCase()]
                : [],
            ),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const resp = await ctx.http.fetch(`${API}/link/unlock`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${account.password}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ link: url }),
    });
    const data = check<{ download_url?: string; unlocked_url?: string }>(resp);
    const link = data.download_url || data.unlocked_url;
    if (!link) {
      throw new Error("cooldebrid: no download link in response");
    }
    return { url: link };
  },
});
