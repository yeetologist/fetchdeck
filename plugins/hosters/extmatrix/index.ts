import { cookieHeader, parseJsonObject } from "../../lib/common.ts";
import { loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import { accountError, blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[A-Za-z0-9]+\\.)?extmatrix\\.com/(?:v2/)?files/([A-Za-z0-9]+)(?:/([^/?#]*?)(?:\\.html)?)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const ORIGIN = "https://www.extmatrix.com";
const API_BASE = `${ORIGIN}/v2/api`;

interface ApiError {
  readonly code?: string;
  readonly message?: string;
}

interface CheckLinksResponse {
  readonly items?: readonly {
    readonly fileId?: string;
    readonly status?: string;
    readonly name?: string;
    readonly size?: number | string;
  }[];
}

interface LoginResponse {
  readonly user?: {
    readonly id?: number;
    readonly name?: string;
    readonly isPremium?: boolean;
    readonly premiumEnd?: number;
  };
  readonly error?: ApiError;
}

interface DownloadInfoResponse {
  readonly viewer?: {
    readonly loggedIn?: boolean;
  };
  readonly file?: {
    readonly name?: string;
    readonly size?: number | string;
    readonly premiumOnly?: boolean;
    readonly unavailable?: boolean;
  };
  readonly error?: ApiError;
}

interface DownloadLinkResponse {
  readonly url?: string;
  readonly error?: ApiError;
}

function contentUrl(fid: string): string {
  return `${ORIGIN}/v2/files/${fid}`;
}

export default defineHosterPlugin({
  manifest: {
    id: "extmatrix",
    name: "ExtMatrix",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const resp = await ctx.http.fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          login: account.username,
          password: account.password,
        }),
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      const data = parseJson<LoginResponse>(resp.text);
      if (data?.error) {
        if (data.error.code === "invalid_credentials") {
          throw accountError("invalid", data.error.message || "extmatrix.com rejected the login");
        }
        if (data.error.code === "captcha_required") {
          throw new Error("extmatrix.com login demands a captcha");
        }
        throw new Error(data.error.message || data.error.code || "extmatrix.com login failed");
      }
      if (resp.status < 200 || resp.status >= 300 || !data?.user) {
        throw new Error(`extmatrix.com login returned HTTP ${resp.status}`);
      }
      const premium = data.user.isPremium === true;
      const session = cookieHeader(resp.headers);
      if (premium && session === undefined) {
        throw new Error("extmatrix.com login returned no session cookies");
      }
      const expiresAt =
        premium && typeof data.user.premiumEnd === "number" && data.user.premiumEnd > 0
          ? data.user.premiumEnd * 1000
          : undefined;
      return {
        valid: true,
        premium,
        expiresAt,
        session: premium ? session : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fid = match[1];
    const resp = await ctx.http.fetch(`${API_BASE}/files/check-links`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ urls: contentUrl(fid) }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`extmatrix.com check-links returned HTTP ${resp.status}`);
    }
    const data = parseJsonObject<CheckLinksResponse>(resp.text, "extmatrix.com check-links");
    const item = (data.items ?? []).find((entry) => entry.fileId === fid);
    if (item?.status !== "valid") {
      return { state: "offline" };
    }
    const parsedSize = item.size !== undefined ? Number(item.size) : Number.NaN;
    return {
      state: "online",
      filename: item.name?.trim() || fid,
      sizeBytes: Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : undefined,
    };
  },

  async resolveDownload(ctx, url, account) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid extmatrix.com url");
    }
    const fid = match[1];
    if (account?.session === undefined) {
      throw new Error("extmatrix.com requires a premium account");
    }
    const pageUrl = contentUrl(fid);
    const infoResp = await ctx.http.fetch(`${API_BASE}/download/${encodeURIComponent(fid)}`, {
      headers: {
        Accept: "application/json",
        Cookie: account.session,
        Origin: ORIGIN,
        Referer: pageUrl,
      },
    });
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    const info = parseJson<DownloadInfoResponse>(infoResp.text);
    if (infoResp.status === 401 || info?.viewer?.loggedIn === false) {
      throw accountError("invalid", "extmatrix.com session expired");
    }
    if (infoResp.status === 404 || info?.error?.code === "file_not_found") {
      throw new Error("file not found on extmatrix.com");
    }
    if (infoResp.status < 200 || infoResp.status >= 300 || !info) {
      throw new Error(`extmatrix.com download info returned HTTP ${infoResp.status}`);
    }
    if (info.file?.unavailable) {
      throw new Error("file temporarily unavailable on extmatrix.com");
    }

    const linkResp = await ctx.http.fetch(`${API_BASE}/download/${encodeURIComponent(fid)}/link`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Cookie: account.session,
        Origin: ORIGIN,
        Referer: pageUrl,
      },
      body: "{}",
    });
    if (isChallenge(linkResp)) {
      throw blockedError();
    }
    if (linkResp.status === 401) {
      throw accountError("invalid", "extmatrix.com session expired");
    }
    if (linkResp.status < 200 || linkResp.status >= 300) {
      const errData = parseJson<DownloadLinkResponse>(linkResp.text);
      if (
        errData?.error?.code === "file_unavailable" ||
        errData?.error?.code === "file_not_found"
      ) {
        throw new Error("file not found on extmatrix.com");
      }
      throw new Error(
        errData?.error?.message || `extmatrix.com link endpoint returned HTTP ${linkResp.status}`,
      );
    }
    const linkData = parseJsonObject<DownloadLinkResponse>(linkResp.text, "extmatrix.com link");
    const dlUrl = linkData.url?.trim();
    if (!dlUrl) {
      throw new Error(linkData.error?.message || "extmatrix.com returned no download url");
    }
    return {
      url: dlUrl,
      filename: info.file?.name?.trim() || undefined,
    };
  },
});
