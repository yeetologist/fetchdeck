import { cookieHeader, utf8Bytes } from "../../lib/common.ts";
import { bytesToBase64 } from "../../lib/mega.ts";
import { apiError, type ErrorCodes, form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  type AccountCredentials,
  accountError,
  blockedError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
  hostUnavailableError,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://high-way.me/apiV2.php";
const LOAD_BASE = "https://high-way.me/load.php";
const UA = "FetchDeck";
const IGNORED_HOST_NAMES = new Set(["beta", "tv recorder", "webdav", "usenet"]);

const CODES: ErrorCodes<number> = {
  invalid: [1],
  hostDown: [10, 11, 14, 15],
  quota: [3, 5],
};

interface ApiBaseResponse {
  readonly code?: number;
  readonly error?: string;
}

interface HosterEntry {
  readonly name?: string;
  readonly active?: number;
}

interface AccountApiResponse extends ApiBaseResponse {
  readonly premium?: boolean;
  readonly user?: {
    readonly premium_bis?: number;
    readonly premium_traffic?: number;
    readonly remain_free_traffic?: number;
  };
  readonly hoster?: readonly HosterEntry[];
}

interface LoadResponse extends ApiBaseResponse {
  readonly download?: string;
  readonly cache?: string;
  readonly cacheStatus?: string;
  readonly for_jd?: string;
}

function basicAuthHeader(account: AccountCredentials): string {
  return `Basic ${bytesToBase64(utf8Bytes(`${account.username}:${account.password}`))}`;
}

function parseApi<T extends ApiBaseResponse>(resp: HttpResponse): T {
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const parsed = parseJson<T>(resp.text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`high-way.me returned invalid JSON (HTTP ${resp.status})`);
  }
  const code = typeof parsed.code === "number" ? parsed.code : 0;
  if (code === 0 && !parsed.error) {
    return parsed;
  }
  if (code === 2) {
    throw accountError("invalid", parsed.error || "high-way.me session expired");
  }
  if (code === 9) {
    throw new Error("high-way.me: file not found");
  }
  throw apiError(CODES, code, `high-way.me: ${parsed.error ?? `error ${code}`} (${code})`);
}

async function performLogin(
  ctx: HostContext,
  account: AccountCredentials,
): Promise<string | undefined> {
  if (account.username.trim().length === 0 || account.password.length === 0) {
    throw accountError("invalid", "high-way.me username and password are required");
  }
  const resp = await ctx.http.fetch(`${API_BASE}?login`, {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(account),
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form({ user: account.username, pass: account.password }),
  });
  parseApi<ApiBaseResponse>(resp);
  return cookieHeader(resp.headers);
}

async function callLoad(
  ctx: HostContext,
  url: string,
  account: AccountCredentials,
  cookie?: string,
): Promise<LoadResponse> {
  const headers: Record<string, string> = {
    Authorization: basicAuthHeader(account),
    "User-Agent": UA,
    Accept: "application/json",
  };
  if (cookie) {
    headers.Cookie = cookie;
  }
  const resp = await ctx.http.fetch(`${LOAD_BASE}?json=1&link=${encodeURIComponent(url)}`, {
    headers,
  });
  return parseApi<LoadResponse>(resp);
}

export default defineMultihostPlugin({
  manifest: {
    id: "highway",
    name: "High-Way.me",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const cookie = await performLogin(ctx, account);
      const headers: Record<string, string> = {
        Authorization: basicAuthHeader(account),
        "User-Agent": UA,
        Accept: "application/json",
      };
      if (cookie) {
        headers.Cookie = cookie;
      }
      const infoResp = await ctx.http.fetch(`${API_BASE}?hoster&user`, { headers });
      const info = parseApi<AccountApiResponse>(infoResp);
      const premium = info.premium === true;
      const premiumUntil = info.user?.premium_bis;
      const expiresAt =
        premium && typeof premiumUntil === "number" && premiumUntil > 0
          ? premiumUntil * 1000
          : undefined;
      const rawTraffic = premium ? info.user?.premium_traffic : info.user?.remain_free_traffic;
      const trafficLeftBytes =
        typeof rawTraffic === "number" && rawTraffic >= 0 ? rawTraffic : undefined;
      const hosts: string[] = [];
      for (const entry of info.hoster ?? []) {
        const name = entry.name?.trim().toLowerCase() ?? "";
        if (
          name.length > 0 &&
          !IGNORED_HOST_NAMES.has(name) &&
          name.includes(".") &&
          entry.active === 1
        ) {
          hosts.push(name);
        }
      }

      return {
        valid: true,
        premium,
        expiresAt,
        trafficLeftBytes,
        session: cookie,
        hosts,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    let cookie = account.session ?? (await performLogin(ctx, account));
    let data: LoadResponse;
    try {
      data = await callLoad(ctx, url, account, cookie);
    } catch (e) {
      if (
        account.session !== undefined &&
        e instanceof Error &&
        e.message.startsWith("[fetchdeck-account:invalid]")
      ) {
        cookie = await performLogin(ctx, account);
        data = await callLoad(ctx, url, account, cookie);
      } else {
        throw e;
      }
    }

    const dlUrl = data.download?.trim();
    if (dlUrl) {
      return { url: dlUrl };
    }
    if (data.cache) {
      throw hostUnavailableError(
        data.for_jd?.trim() || "high-way.me: file is queued for server-side caching",
      );
    }
    throw new Error("high-way.me returned no download url");
  },
});
