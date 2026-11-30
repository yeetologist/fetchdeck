import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { sha256Hex } from "../../lib/sha256.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://get24.org";

// `reason` strings from the API. "no transfer" and other daily caps stay plain errors; only a
// rejected login or an unavailable filehost changes the account state.
const CODES: ErrorCodes<string> = {
  invalid: ["invalid credentials", "missing credentials", "user not activated"],
  hostDown: [
    "premium required",
    "premiumX required",
    "host daily limit exceeded",
    "host not supported",
    "host disabled",
  ],
  quota: [],
};

interface Reply {
  ok?: boolean;
  reason?: string;
  plan?: string;
  date_expire?: string;
  transfer_left_gib?: number;
  transfer_left?: number;
  url?: string;
}

function check<T>(resp: HttpResponse): T & Reply {
  const body = parseJson<T & Reply>(resp.text);
  if (body?.ok === true) {
    return body;
  }
  const reason = body?.reason;
  throw apiError(CODES, reason, `get24: ${reason ?? `HTTP ${resp.status}`}`);
}

/** `/api/hosts/enabled` answers a bare array, not the `{ok}` envelope. */
function hostList(resp: HttpResponse): string[] {
  const body = parseJson<string[]>(resp.text);
  if (!Array.isArray(body)) {
    throw new Error(`get24: unexpected hosts response (HTTP ${resp.status})`);
  }
  return body;
}

/** `yyyy-MM-dd[ HH:mm:ss]`, read as UTC like the API emits it. */
function utcMillis(raw: string | undefined): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/.exec(raw ?? "");
  if (m === null) {
    return undefined;
  }
  return Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4] ?? 0),
    Number(m[5] ?? 0),
    Number(m[6] ?? 0),
  );
}

function credentials(account: { username: string; password: string }): string {
  return form({ email: account.username, passwd_sha256: sha256Hex(account.password) });
}

export default defineMultihostPlugin({
  manifest: {
    id: "get24",
    name: "GeT24",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The API takes the e-mail and a SHA-256 of the password on every call, so there is no session.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = check(await apiFetch(ctx, `${API}/api/login`, undefined, credentials(account)));
      const hosts = hostList(await apiFetch(ctx, `${API}/api/hosts/enabled`));
      const left = info.transfer_left_gib ?? info.transfer_left;
      return {
        valid: true,
        premium: (info.plan ?? "").toLowerCase() !== "free",
        expiresAt: utcMillis(info.date_expire),
        trafficLeftBytes:
          typeof left === "number" ? Math.max(0, Math.round(left * 1024 ** 3)) : undefined,
        hosts: [
          ...new Set(hosts.filter((host) => host.includes(".")).map((host) => host.toLowerCase())),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check<{ url?: string }>(
      await apiFetch(
        ctx,
        `${API}/api/debrid/geturl`,
        undefined,
        `${credentials(account)}&link=${encodeURIComponent(url)}`,
      ),
    );
    if (!data.url) {
      throw new Error("get24: no download link in response");
    }
    return { url: data.url };
  },
});
