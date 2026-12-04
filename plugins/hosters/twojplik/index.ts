import { parseJsonObject } from "../../lib/common.ts";
import { form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import { accountError, blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:twojplik\\.to|twojplik\\.pl|plik\\.to)/(?:(?:download|view)/)?([A-Z0-9-]{20,})(?:/([^/?#]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://jd2.twojplik.pl/api/v1";

interface FileEntry {
  readonly code?: string;
  readonly url?: string;
  readonly name?: string;
  readonly size?: number;
  readonly status?: boolean;
}

interface FilesDataResponse {
  readonly status?: boolean;
  readonly alertText?: string;
  readonly data?: {
    readonly files?: readonly FileEntry[];
  };
}

interface PremiumInfo {
  readonly expireTime?: number;
  readonly transferLeft?: number;
  readonly transferLimit?: number;
  readonly name?: string;
}

interface UserRecord {
  readonly sessionKey?: string;
  readonly premium?: PremiumInfo | null;
}

interface SessionResponse {
  readonly status?: boolean;
  readonly alertText?: string;
  readonly data?:
    | (UserRecord & {
        readonly user?: UserRecord;
      })
    | readonly unknown[];
}

interface DirectlinkResponse {
  readonly status?: boolean;
  readonly alertText?: string;
  readonly data?: {
    readonly file?: {
      readonly directlink?: string;
      readonly name?: string;
    };
  };
}

function parseUrl(url: string): { readonly fid: string; readonly fallbackName?: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  let fallbackName: string | undefined;
  if (match[2]) {
    try {
      fallbackName = decodeURIComponent(match[2]).trim() || undefined;
    } catch {
      fallbackName = match[2].trim() || undefined;
    }
  }
  return { fid: match[1], fallbackName };
}

function extractUser(data: SessionResponse["data"]): UserRecord | undefined {
  if (!data || Array.isArray(data)) {
    return undefined;
  }
  return data.user ?? data;
}

function toAccountInfo(user: UserRecord, fallbackSession?: string) {
  const prem = user.premium;
  const premium = prem !== null && prem !== undefined;
  const sessionKey = user.sessionKey ?? fallbackSession;
  return {
    valid: true as const,
    premium,
    expiresAt:
      premium && typeof prem.expireTime === "number" && prem.expireTime > 0
        ? prem.expireTime * 1000
        : undefined,
    trafficLeftBytes:
      premium && typeof prem.transferLeft === "number" && prem.transferLeft >= 0
        ? prem.transferLeft
        : undefined,
    session: premium && sessionKey ? sessionKey : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "twojplik",
    name: "TwojPlik",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.session !== undefined) {
        const sessResp = await ctx.http.fetch(`${API_BASE}/user/getUserSession`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: form({ sessionKey: account.session }),
        });
        if (isChallenge(sessResp)) {
          throw blockedError();
        }
        const sessData = parseJson<SessionResponse>(sessResp.text);
        if (sessData?.status === true) {
          const user = extractUser(sessData.data);
          if (user) {
            return toAccountInfo(user, account.session);
          }
        }
      }

      const resp = await ctx.http.fetch(`${API_BASE}/user/getUserSession`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form({
          login: account.username.trim(),
          password: account.password,
        }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`twojplik login returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<SessionResponse>(resp.text, "twojplik login");
      if (data.status !== true) {
        throw accountError("invalid", data.alertText || "twojplik rejected the credentials");
      }
      const user = extractUser(data.data);
      if (!user) {
        throw new Error("twojplik login returned no user object");
      }
      return toAccountInfo(user);
    });
  },

  async checkOnline(ctx, url) {
    const parsed = parseUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(`${API_BASE}/file/getFilesData`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form({ files: `${parsed.fid}|` }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`twojplik checkOnline returned HTTP ${resp.status}`);
    }
    const payload = parseJsonObject<FilesDataResponse>(resp.text, "twojplik getFilesData");
    const files = payload.data?.files ?? [];
    const entry = files.find((f) => f.code === parsed.fid || f.url === parsed.fid) ?? files[0];
    if (!entry || entry.status === false) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: entry.name?.trim() || parsed.fallbackName || parsed.fid,
      sizeBytes: typeof entry.size === "number" && entry.size >= 0 ? entry.size : undefined,
    };
  },

  async resolveDownload(ctx, url, account) {
    const parsed = parseUrl(url);
    if (!parsed) {
      throw new Error("invalid twojplik url");
    }
    if (account?.session === undefined) {
      throw new Error("twojplik requires a premium account");
    }

    const resp = await ctx.http.fetch(`${API_BASE}/file/getDirectlink`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form({
        fileCode: parsed.fid,
        sessionKey: account.session,
      }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 401) {
      throw accountError("invalid", "twojplik session expired");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`twojplik getDirectlink returned HTTP ${resp.status}`);
    }
    const payload = parseJsonObject<DirectlinkResponse>(resp.text, "twojplik getDirectlink");
    if (payload.status !== true) {
      const msg = payload.alertText || "twojplik download failed";
      if (/file not found/i.test(msg)) {
        throw new Error("file not found on twojplik");
      }
      if (/session|sesj|auth|invalid|expired|wyga|nieprawid/i.test(msg)) {
        throw accountError("invalid", msg);
      }
      throw new Error(msg);
    }

    const dlUrl = payload.data?.file?.directlink?.trim();
    if (!dlUrl) {
      throw new Error("twojplik returned no directlink");
    }
    return {
      url: dlUrl,
      filename: payload.data?.file?.name?.trim() || parsed.fallbackName,
    };
  },
});
