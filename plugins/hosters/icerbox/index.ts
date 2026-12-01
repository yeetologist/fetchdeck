import { parseUtcDateTime } from "../../lib/common.ts";
import { form, loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?icerbox\\.com/([A-Z0-9]{8})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://icerbox.com/api/v1";
const LOGIN_RECAPTCHA_KEY = "6LcKRRITAAAAAExk3Pb2MfEBMP7HGTk8HG4cRBXv";

interface FileEntry {
  readonly id?: string;
  readonly status?: string;
  readonly name?: string;
  readonly size?: number;
  readonly free_available?: boolean;
}

interface FilesResponse {
  readonly data?: readonly FileEntry[];
  readonly status_code?: number;
  readonly message?: string;
  readonly err?: string;
}

interface LoginResponse {
  readonly token?: string;
  readonly status_code?: number;
  readonly message?: string;
  readonly err?: string;
}

interface AccountResponse {
  readonly status_code?: number;
  readonly message?: string;
  readonly err?: string;
  readonly data?: {
    readonly has_premium?: boolean;
    readonly downloaded?: number;
    readonly downloaded_today?: number;
    readonly package?: {
      readonly bandwidth?: number;
      readonly volume?: number;
    };
    readonly premium?: {
      readonly date?: string;
    };
  };
}

interface TicketResponse {
  readonly url?: string;
  readonly status_code?: number;
  readonly message?: string;
  readonly err?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function checkApiEnvelope<T extends { status_code?: number; message?: string; err?: string }>(
  status: number,
  text: string,
  context: "account" | "file",
): T {
  const parsed = parseJson<unknown>(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw accountError("invalid", "icerbox returned invalid JSON");
  }
  const data = parsed as T;
  if (data.err) {
    throw accountError("invalid", data.message || data.err);
  }
  const code = typeof data.status_code === "number" ? data.status_code : status;
  if (code === 200) {
    return data;
  }
  if (code === 401) {
    throw accountError("invalid", data.message || "icerbox rejected the credentials");
  }
  if (code === 404) {
    throw new Error("file not found on icerbox");
  }
  if (code === 422 || code === 429) {
    throw new Error(data.message || `icerbox rate limited (${code})`);
  }
  if (context === "account") {
    throw accountError("invalid", data.message || `icerbox error ${code}`);
  }
  throw new Error(data.message || `icerbox API error ${code}`);
}

async function fetchFileEntry(ctx: HostContext, fid: string): Promise<FileEntry | null> {
  const resp = await ctx.http.fetch(`${API_BASE}/files?ids=${encodeURIComponent(fid)}`, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  const body = checkApiEnvelope<FilesResponse>(resp.status, resp.text, "file");
  const entry = (body.data ?? []).find((item) => item.id?.toUpperCase() === fid.toUpperCase());
  if (entry?.status?.toLowerCase() !== "active") {
    return null;
  }
  return entry;
}

async function authenticate(ctx: HostContext, email: string, password: string): Promise<string> {
  const fields: Record<string, string> = { email, password };
  let resp = await ctx.http.fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form(fields),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 429) {
    const captchaToken = await ctx.captcha.solve({
      kind: "token",
      provider: "recaptcha",
      siteKey: LOGIN_RECAPTCHA_KEY,
      pageUrl: "https://icerbox.com/",
    });
    resp = await ctx.http.fetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form({ ...fields, "g-recaptcha-response": captchaToken }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
  }
  const data = checkApiEnvelope<LoginResponse>(resp.status, resp.text, "account");
  const token = data.token?.trim();
  if (!token) {
    throw new Error("icerbox login returned no token");
  }
  return token;
}

export default defineHosterPlugin({
  manifest: {
    id: "icerbox",
    name: "IcerBox",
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
        throw accountError("invalid", "icerbox email and password are required");
      }
      let token = account.session;
      let accResp: AccountResponse | undefined;
      if (token) {
        const resp = await ctx.http.fetch(`${API_BASE}/user/account`, {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (isChallenge(resp)) {
          throw blockedError();
        }
        try {
          accResp = checkApiEnvelope<AccountResponse>(resp.status, resp.text, "account");
        } catch (e) {
          if (!(e instanceof Error) || !e.message.startsWith("[fetchdeck-account:invalid]")) {
            throw e;
          }
          token = undefined;
        }
      }
      if (!token || !accResp) {
        token = await authenticate(ctx, account.username, account.password);
        const resp = await ctx.http.fetch(`${API_BASE}/user/account`, {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (isChallenge(resp)) {
          throw blockedError();
        }
        accResp = checkApiEnvelope<AccountResponse>(resp.status, resp.text, "account");
      }

      const d = accResp.data;
      const premium = d?.has_premium === true;
      let expiresAt: number | undefined;
      let trafficLeftBytes: number | undefined;
      if (premium && d) {
        const cleanDate = d.premium?.date?.replace(/\.\d+$/, "");
        expiresAt = parseUtcDateTime(cleanDate);
        const bw = d.package?.bandwidth;
        const vol = d.package?.volume;
        const dl = d.downloaded ?? 0;
        const dlToday = d.downloaded_today ?? 0;
        if (typeof bw === "number" && typeof vol === "number") {
          const maxDaily = Math.min(Math.max(0, bw - dl), vol);
          trafficLeftBytes = Math.max(0, maxDaily - dlToday);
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

  async checkOnline(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      return { state: "offline" };
    }
    const entry = await fetchFileEntry(ctx, fid);
    if (!entry) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: entry.name?.trim() || fid,
      sizeBytes: typeof entry.size === "number" ? entry.size : undefined,
    };
  },

  async resolveDownload(ctx, url, account) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid icerbox url");
    }
    const entry = await fetchFileEntry(ctx, fid);
    if (!entry) {
      throw new Error("file not found on icerbox");
    }
    if (!account?.session) {
      throw new Error("icerbox: premium account required");
    }

    const resp = await ctx.http.fetch(`${API_BASE}/dl/ticket`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: `Bearer ${account.session}`,
      },
      body: form({ file: fid }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    const data = checkApiEnvelope<TicketResponse>(resp.status, resp.text, "file");
    const dlUrl = data.url?.trim();
    if (!dlUrl) {
      throw new Error("icerbox ticket returned no download url");
    }
    return {
      url: dlUrl,
      filename: entry.name?.trim() || undefined,
    };
  },
});
