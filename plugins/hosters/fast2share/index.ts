import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:fast2share\\.com|f2s\\.im)/f/([A-Za-z0-9-]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.fast2share.com/v1";
const WEB_BASE = "https://fast2share.com";
const CLIENT_NAME = "FetchDeck";

interface ApiErrorBody {
  readonly error?: string;
}

interface LoginResponse extends ApiErrorBody {
  readonly token?: string;
  readonly need_2fa?: boolean;
}

interface UserResponse extends ApiErrorBody {
  readonly plan?: {
    readonly name?: string;
  };
  readonly download_quota?: {
    readonly unlimited?: boolean;
    readonly remaining_bytes?: number | null;
  };
}

interface SettingsResponse extends ApiErrorBody {
  readonly plan?: {
    readonly name?: string;
    readonly expires_at?: string | null;
    readonly is_premium?: boolean;
  };
}

interface FileMetaResponse extends ApiErrorBody {
  readonly name?: string;
  readonly size?: number;
  readonly status?: string;
  readonly access?: string;
}

interface FileDownloadResponse extends ApiErrorBody {
  readonly download_url?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

/** Parses ISO 8601 and PostgreSQL `timestamptz` strings into epoch milliseconds. */
function parseApiDate(raw: string | null | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-]\d{2})(?::?(\d{2}))?)?$/.exec(
      raw.trim(),
    );
  if (!match) {
    return undefined;
  }
  const baseUtc = Date.UTC(
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10) - 1,
    Number.parseInt(match[3], 10),
    Number.parseInt(match[4], 10),
    Number.parseInt(match[5], 10),
    Number.parseInt(match[6], 10),
  );
  if (!match[7]) {
    return baseUtc;
  }
  const sign = match[7].startsWith("-") ? -1 : 1;
  const offHours = Number.parseInt(match[7].slice(1), 10);
  const offMins = match[8] ? Number.parseInt(match[8], 10) : 0;
  return baseUtc - sign * (offHours * 60 + offMins) * 60_000;
}

async function apiRequest<T extends ApiErrorBody>(
  ctx: HostContext,
  path: string,
  token?: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": CLIENT_NAME,
  };
  if (token !== undefined) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const resp = await ctx.http.fetch(`${API_BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const parsed = parseJson<T>(resp.text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`fast2share ${path} returned invalid JSON`);
  }
  return { status: resp.status, data: parsed };
}

function throwApiFailure(status: number, data: ApiErrorBody, context: "account" | "file"): never {
  const msg = data.error?.trim() || `fast2share returned HTTP ${status}`;
  if (status === 401) {
    throw accountError("invalid", msg);
  }
  if (status === 403) {
    if (context === "account") {
      throw accountError("quota", msg);
    }
    throw new Error(msg);
  }
  if (status === 404) {
    throw new Error("file not found on fast2share");
  }
  if (status === 429) {
    throw new Error(msg);
  }
  throw new Error(msg);
}

async function checkWebsite(
  ctx: HostContext,
  fid: string,
): Promise<
  { found: false } | { found: true; filename?: string; sizeBytes?: number; premiumOnly: boolean }
> {
  const resp = await ctx.http.fetch(`${WEB_BASE}/f/${fid}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`fast2share returned HTTP ${resp.status}`);
  }
  const rawName = ctx.html.select(resp.text, "h1.fb-dl__name")[0]?.text.trim();
  const filename = rawName ? decodeHtmlEntities(rawName).trim() : undefined;
  const rawSize =
    /class="fb-dl__meta"[^>]*>\s*<span><b>([^<]+)<\/b>/i.exec(resp.text)?.[1] ?? undefined;
  const sizeBytes = parseHumanSize(rawSize);
  const premiumOnly = />\s*Downloading is a Premium feature/i.test(resp.text);
  return { found: true, filename, sizeBytes, premiumOnly };
}

export default defineHosterPlugin({
  manifest: {
    id: "fast2share",
    name: "Fast2Share",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      if (account.username.trim().length === 0 || account.password.length === 0) {
        throw accountError("invalid", "fast2share email and password are required");
      }
      const loginRes = await apiRequest<LoginResponse>(ctx, "/auth/login", undefined, {
        email: account.username,
        password: account.password,
        device_name: CLIENT_NAME,
      });
      if (loginRes.status >= 400) {
        throwApiFailure(loginRes.status, loginRes.data, "account");
      }
      if (loginRes.data.need_2fa === true) {
        throw new Error("fast2share 2FA accounts are not supported");
      }
      const token = loginRes.data.token?.trim();
      if (!token) {
        throw new Error("fast2share login returned no token");
      }

      const userRes = await apiRequest<UserResponse>(ctx, "/user", token);
      if (userRes.status >= 400) {
        throwApiFailure(userRes.status, userRes.data, "account");
      }
      const planName = userRes.data.plan?.name?.trim() ?? "";
      let premium = planName.length > 0 && planName.toLowerCase() !== "free";

      const quota = userRes.data.download_quota;
      const trafficLeftBytes =
        quota && quota.unlimited !== true && typeof quota.remaining_bytes === "number"
          ? Math.max(0, quota.remaining_bytes)
          : undefined;

      let expiresAt: number | undefined;
      if (premium) {
        const settingsRes = await apiRequest<SettingsResponse>(ctx, "/account/settings", token);
        if (settingsRes.status >= 400) {
          throwApiFailure(settingsRes.status, settingsRes.data, "account");
        }
        if (settingsRes.data.plan?.is_premium === false) {
          premium = false;
        } else {
          expiresAt = parseApiDate(settingsRes.data.plan?.expires_at);
        }
      }

      return {
        valid: true,
        premium,
        expiresAt,
        trafficLeftBytes,
        session: premium ? token : undefined,
      };
    });
  },

  async checkOnline(ctx, url, account) {
    const fid = extractFileId(url);
    if (!fid) {
      return { state: "offline" };
    }
    if (account?.session) {
      const metaRes = await apiRequest<FileMetaResponse>(ctx, `/files/${fid}`, account.session);
      if (metaRes.status === 404 || metaRes.data.status === "failed") {
        return { state: "offline" };
      }
      if (metaRes.status >= 400) {
        throwApiFailure(metaRes.status, metaRes.data, "file");
      }
      return {
        state: "online",
        filename: metaRes.data.name,
        sizeBytes: typeof metaRes.data.size === "number" ? metaRes.data.size : undefined,
      };
    }

    const web = await checkWebsite(ctx, fid);
    if (!web.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: web.filename,
      sizeBytes: web.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid fast2share url");
    }

    if (!account?.session) {
      const web = await checkWebsite(ctx, fid);
      if (!web.found) {
        throw new Error("file not found on fast2share");
      }
      throw new Error(
        web.premiumOnly
          ? "fast2share: premium account required to download this file"
          : "fast2share: premium account required for API downloads",
      );
    }

    const metaRes = await apiRequest<FileMetaResponse>(ctx, `/files/${fid}`, account.session);
    if (metaRes.status >= 400) {
      throwApiFailure(metaRes.status, metaRes.data, "file");
    }
    if (metaRes.data.status === "failed") {
      throw new Error("file not found on fast2share");
    }

    const dlRes = await apiRequest<FileDownloadResponse>(
      ctx,
      `/files/${fid}/download`,
      account.session,
    );
    if (dlRes.status >= 400) {
      throwApiFailure(dlRes.status, dlRes.data, "file");
    }
    const downloadUrl = dlRes.data.download_url?.trim();
    if (!downloadUrl) {
      throw new Error("fast2share API returned no download_url");
    }
    return {
      url: downloadUrl,
      filename: metaRes.data.name,
    };
  },
});
