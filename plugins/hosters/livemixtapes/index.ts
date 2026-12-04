import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
import { loginOrInvalid, parseJson } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9]+\\.)?livemixtapes\\.com/(?:download(?:/mp3)?/\\d+/[a-z0-9-]+\\.html|mixtape/[^/?#]+|play/\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const DOWNLOAD_RE =
  /^https?:\/\/(?:[a-z0-9]+\.)?livemixtapes\.com\/download(\/mp3)?\/(\d+)\/([a-z0-9-]+)\.html(?:[/?#].*)?$/i;
const MIXTAPE_RE = /^https?:\/\/(?:[a-z0-9]+\.)?livemixtapes\.com\/mixtape\/([^/?#]+)(?:[?#].*)?$/i;
const PLAY_RE = /^https?:\/\/(?:[a-z0-9]+\.)?livemixtapes\.com\/play\/(\d+)(?:[/?#].*)?$/i;

const API_BASE = "https://api.livemixtapes.com/v3";
const API_KEY = "CUZD8nfMwMnjzzADA5U2acZPQW806lX9";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.61 Safari/537.36";

interface StoredSession {
  readonly token: string;
  readonly userId: number;
}

interface LoginResponse {
  readonly access_token?: string;
  readonly message?: string;
  readonly user?: {
    readonly id?: number;
    readonly premium?: boolean;
  };
}

interface UserInfoResponse {
  readonly data?: {
    readonly premium?: boolean;
  };
}

interface DownloadApiResponse {
  readonly download_url?: string;
  readonly message?: string;
}

function parseSession(raw: string | undefined): StoredSession | null {
  if (!raw) {
    return null;
  }
  const parsed = parseJson<Partial<StoredSession>>(raw);
  if (
    parsed &&
    typeof parsed.token === "string" &&
    parsed.token.length > 0 &&
    typeof parsed.userId === "number"
  ) {
    return { token: parsed.token, userId: parsed.userId };
  }
  return null;
}

function isVerifyNeeded(finalUrl: string): boolean {
  return finalUrl.includes("verify-user.php");
}

function isOfflinePage(status: number, html: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return />Not Found<\/|The page you requested could not be found\.|<title>404|This mixtape is no longer available for download\.</i.test(
    html,
  );
}

function extractTitleFilename(
  ctx: HostContext,
  html: string,
  url: string,
  fallbackId: string,
): string {
  const rawTitle =
    ctx.html.select(html, "title")[0]?.text ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  let title = rawTitle
    ? decodeHtmlEntities(rawTitle)
        .replace(/\s*Mixtape(?:\s+Hosted by[\s\S]*)?$/i, "")
        .trim()
    : "";
  if (!title) {
    title = fallbackId;
  }
  if (!/\.(?:mp3|zip)$/i.test(title)) {
    const dlMatch = DOWNLOAD_RE.exec(url);
    const isSingleMp3 = dlMatch !== null && Boolean(dlMatch[1]);
    title += isSingleMp3 ? ".mp3" : ".zip";
  }
  return title;
}

function extractDownloadId(html: string, url: string): string | undefined {
  const shareMatch = /\/images\/share\/(\d+)/i.exec(html)?.[1];
  if (shareMatch) {
    return shareMatch;
  }
  const dlMatch = DOWNLOAD_RE.exec(url);
  if (dlMatch) {
    return dlMatch[2];
  }
  return /"id"\s*:\s*(\d+)/.exec(html)?.[1];
}

function filenameFromPlayUrl(finalUrl: string, trackId: string): string {
  const path = splitOriginAndPath(finalUrl)?.path ?? "";
  const segment = path.split("/").pop();
  if (segment && /\.[a-z0-9]{2,5}$/i.test(segment)) {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }
  return `${trackId}.mp3`;
}

async function fetchMixtapePage(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "livemixtapes",
    name: "LiveMixtapes",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const existing = parseSession(account.session);
      if (existing) {
        const userResp = await ctx.http.fetch(`${API_BASE}/users/${existing.userId}`, {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${existing.token}`,
            "User-Agent": USER_AGENT,
          },
        });
        if (isChallenge(userResp)) {
          throw blockedError();
        }
        if (userResp.status === 200) {
          const userInfo = parseJson<UserInfoResponse>(userResp.text);
          return {
            valid: true,
            premium: userInfo?.data?.premium === true,
            session: account.session,
          };
        }
        if (userResp.status !== 401 && userResp.status !== 403) {
          throw new Error(`livemixtapes user check returned HTTP ${userResp.status}`);
        }
      }

      const loginResp = await ctx.http.fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify({
          user: account.username,
          pass: account.password,
        }),
      });
      if (isChallenge(loginResp)) {
        throw blockedError();
      }
      if (loginResp.status === 401 || loginResp.status === 403) {
        throw accountError("invalid", "livemixtapes rejected the login");
      }
      const data = parseJson<LoginResponse>(loginResp.text);
      if (loginResp.status < 200 || loginResp.status >= 300) {
        throw new Error(data?.message || `livemixtapes login returned HTTP ${loginResp.status}`);
      }
      const token = data?.access_token;
      const userId = data?.user?.id;
      if (!token || typeof userId !== "number") {
        throw accountError("invalid", data?.message || "livemixtapes rejected the login");
      }
      return {
        valid: true,
        premium: data.user?.premium === true,
        session: JSON.stringify({ token, userId } satisfies StoredSession),
      };
    });
  },

  async checkOnline(ctx, url) {
    const playMatch = PLAY_RE.exec(url);
    if (playMatch) {
      const resp = await ctx.http.fetch(url, {
        method: "HEAD",
        headers: { "User-Agent": USER_AGENT },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        return { state: "offline" };
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`livemixtapes returned HTTP ${resp.status}`);
      }
      return {
        state: "online",
        filename: filenameFromPlayUrl(resp.finalUrl || url, playMatch[1]),
      };
    }

    const dlMatch = DOWNLOAD_RE.exec(url);
    const mixMatch = MIXTAPE_RE.exec(url);
    const fallbackId = dlMatch?.[2] ?? mixMatch?.[1];
    if (!fallbackId) {
      return { state: "offline" };
    }

    const resp = await fetchMixtapePage(ctx, url);
    if (isVerifyNeeded(resp.finalUrl || url)) {
      return { state: "unknown" };
    }
    if (isOfflinePage(resp.status, resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`livemixtapes returned HTTP ${resp.status}`);
    }
    return {
      state: "online",
      filename: extractTitleFilename(ctx, resp.text, url, fallbackId),
    };
  },

  async resolveDownload(ctx, url, account) {
    const playMatch = PLAY_RE.exec(url);
    if (playMatch) {
      const resp = await ctx.http.fetch(url, {
        method: "HEAD",
        headers: { "User-Agent": USER_AGENT },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("track not found on livemixtapes");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`livemixtapes returned HTTP ${resp.status}`);
      }
      const directUrl = resp.finalUrl || url;
      return {
        url: directUrl,
        filename: filenameFromPlayUrl(directUrl, playMatch[1]),
      };
    }

    const dlMatch = DOWNLOAD_RE.exec(url);
    const mixMatch = MIXTAPE_RE.exec(url);
    const fallbackId = dlMatch?.[2] ?? mixMatch?.[1];
    if (!fallbackId) {
      throw new Error("invalid livemixtapes url");
    }

    const pageResp = await fetchMixtapePage(ctx, url);
    if (isVerifyNeeded(pageResp.finalUrl || url)) {
      throw blockedError("livemixtapes anti-bot verification required");
    }
    if (isOfflinePage(pageResp.status, pageResp.text)) {
      throw new Error("mixtape not found on livemixtapes");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`livemixtapes returned HTTP ${pageResp.status}`);
    }

    const session = parseSession(account?.session);
    const memberOnly =
      !/\bNO SIGN UP\s*\/\s*LOGIN REQUIRED\b/i.test(pageResp.text) &&
      /class=["'][^"']*download-member-only/i.test(pageResp.text);
    if (memberOnly && !session) {
      throw new Error("livemixtapes account required");
    }

    const downloadId = extractDownloadId(pageResp.text, url);
    if (!downloadId) {
      throw new Error("livemixtapes download id not found");
    }
    const filename = extractTitleFilename(ctx, pageResp.text, url, fallbackId);

    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Api-Key": API_KEY,
      "User-Agent": USER_AGENT,
    };
    if (session) {
      headers.Authorization = `Bearer ${session.token}`;
    }

    const apiResp = await ctx.http.fetch(
      `${API_BASE}/mixtapes/${encodeURIComponent(downloadId)}/download`,
      {
        method: "POST",
        headers,
        body: "",
      },
    );
    if (isChallenge(apiResp)) {
      throw blockedError();
    }
    const apiData = parseJson<DownloadApiResponse>(apiResp.text);
    if (apiResp.status === 401 || apiData?.message === "Unauthorized") {
      if (session) {
        throw accountError("invalid", "livemixtapes session expired");
      }
      throw new Error("livemixtapes account required");
    }
    if (apiResp.status < 200 || apiResp.status >= 300) {
      throw new Error(apiData?.message || `livemixtapes api returned HTTP ${apiResp.status}`);
    }
    const dlUrl = apiData?.download_url?.trim();
    if (!dlUrl) {
      throw new Error(apiData?.message || "livemixtapes returned no download url");
    }
    return {
      url: dlUrl,
      filename,
    };
  },
});
