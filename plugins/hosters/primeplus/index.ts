import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?primeplus\\.pro/file/([a-f0-9]{13})(?:/([^/?#]+))?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.primeplus.pro/v1";
const RECAPTCHA_SITE_KEY = "6LcsvPkhAAAAAIDzB5oGnzO5v7ucUxcabuRg907j";
const CLIENT_ID = "pp_web_app";
const CLIENT_SECRET = "bNAujASUlxCGB4J39mwBZneM734FHwOn";

interface FileInfo {
  readonly name?: string;
  readonly size?: number;
  readonly isDeleted?: boolean;
  readonly isAvailableForFree?: boolean;
}

interface DownloadResponse {
  readonly downloadUrl?: string;
  readonly timeRemain?: number;
}

let cachedToken: string | undefined;
let tokenExpires = 0;

async function getAccessToken(ctx: HostContext) {
  const now = Date.now();
  if (cachedToken && tokenExpires > now) {
    return cachedToken;
  }
  const resp = await ctx.http.fetch(`${API_BASE}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    }),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`primeplus auth returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<{ access_token?: string }>(resp.text, "primeplus auth");
  if (!data.access_token) {
    throw new Error("primeplus auth missing access_token");
  }
  cachedToken = data.access_token as string;
  tokenExpires = now + 55 * 60 * 1000; // reasonable lifetime before refresh
  return cachedToken;
}

export default defineHosterPlugin({
  manifest: {
    id: "primeplus",
    name: "PrimePlus",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fid = match[1];
    const token = await getAccessToken(ctx);
    const resp = await ctx.http.fetch(`${API_BASE}/files/${encodeURIComponent(fid)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`primeplus returned HTTP ${resp.status}`);
    }
    const info = parseJsonObject<FileInfo>(resp.text, "primeplus file");
    if (info.isDeleted === true) {
      return { state: "offline" };
    }
    if (!info.name) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.name,
      ...(typeof info.size === "number" && info.size > 0 ? { sizeBytes: info.size } : {}),
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid primeplus url");
    }
    const fid = match[1];
    const token = await getAccessToken(ctx);

    const infoResp = await ctx.http.fetch(`${API_BASE}/files/${encodeURIComponent(fid)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    if (infoResp.status === 404 || infoResp.status === 410) {
      throw new Error("file not found on primeplus");
    }
    if (infoResp.status < 200 || infoResp.status >= 300) {
      throw new Error(`primeplus returned HTTP ${infoResp.status}`);
    }
    const info = parseJsonObject<FileInfo>(infoResp.text, "primeplus file");
    if (info.isDeleted === true) {
      throw new Error("primeplus file has been deleted");
    }
    if (info.isAvailableForFree !== true) {
      throw new Error("primeplus file requires premium account");
    }

    // Attempt download with captcha first
    const token2 = await ctx.captcha.solve({
      kind: "token",
      provider: "recaptcha",
      siteKey: RECAPTCHA_SITE_KEY,
      pageUrl: url,
    });

    const query = [
      "captchaType=invisibleReCaptcha",
      `captchaValue=${encodeURIComponent(token2)}`,
      "guestSpeed=false",
      "days=90",
    ].join("&");
    const captchaUrl = `${API_BASE}/files/${encodeURIComponent(fid)}/download?${query}`;
    const capResp = await ctx.http.fetch(captchaUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (isChallenge(capResp)) {
      throw blockedError();
    }
    // 403 with timeRemain → IP blocked, need to wait
    if (capResp.status === 403 || capResp.status < 200 || capResp.status >= 300) {
      const download = parseJsonObject<DownloadResponse>(capResp.text, "primeplus download");
      if (download.timeRemain && download.timeRemain >= 180) {
        throw new Error(`primeplus IP blocked for ${download.timeRemain}s`);
      }
      if (download.timeRemain) {
        await ctx.wait(Math.min(download.timeRemain, 600));
      }
      if (download.downloadUrl) {
        return { url: download.downloadUrl, filename: info.name };
      }
    }
    const download = parseJsonObject<DownloadResponse>(capResp.text, "primeplus download");
    if (download.downloadUrl) {
      return { url: download.downloadUrl, filename: info.name };
    }

    // Fallback: try without captcha params
    const fallbackUrl = `${API_BASE}/files/${encodeURIComponent(fid)}/download?days=90`;
    const fallResp = await ctx.http.fetch(fallbackUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (isChallenge(fallResp)) {
      throw blockedError();
    }
    if (fallResp.status < 200 || fallResp.status >= 300) {
      throw new Error(`primeplus fallback download returned HTTP ${fallResp.status}`);
    }
    const fallDownload = parseJsonObject<DownloadResponse>(fallResp.text, "primeplus download");
    if (!fallDownload.downloadUrl) {
      throw new Error("primeplus download link not found");
    }
    return { url: fallDownload.downloadUrl, filename: info.name };
  },
});
