import {
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|classic\\.)?filefactory\\.com/(?:(?:file|image|preview|stream)/([a-z0-9]+)(?:/([^/?#]+))?|trafficshare/[a-f0-9]{32}/([a-z0-9]+)/?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DEFAULT_COOKIES =
  "filefactory_relaunch=seen; ff_relaunch_message_seen=true; filefactory_stream=seen; cookieConsent=accepted; locale=en_US.utf8";
const MAX_WAIT_SECS = 600;

interface InitiateResponse {
  readonly url?: string;
  readonly downloadUrl?: string;
  readonly filename?: string;
  readonly error?: string;
}

function parseUrl(url: string): {
  fid: string;
  slugFilename?: string;
  isPreview: boolean;
  isTrafficShare: boolean;
} | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fid = match[1] ?? match[3];
  let slugFilename: string | undefined;
  if (match[2]) {
    try {
      slugFilename = decodeURIComponent(match[2]);
    } catch {
      slugFilename = match[2];
    }
  }
  return {
    fid,
    slugFilename,
    isPreview: /\/preview\//i.test(url),
    isTrafficShare: /\/trafficshare\//i.test(url),
  };
}

function getJsonString(html: string, key: string): string | undefined {
  const re = new RegExp(`"${key}(?:\\\\)?"\\s*:\\s*(?:\\\\)?"((?:\\\\.|[^"\\\\])*)(?:\\\\)?"`, "i");
  const match = re.exec(html);
  if (!match) {
    return undefined;
  }
  return match[1].replace(/\\"/g, '"').replace(/\\\//g, "/").trim() || undefined;
}

function getJsonNumber(html: string, key: string): number | undefined {
  const re = new RegExp(`"${key}(?:\\\\)?"\\s*:\\s*(\\d+)`, "i");
  const match = re.exec(html);
  if (!match) {
    return undefined;
  }
  const n = Number.parseInt(match[1], 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function getJsonBool(html: string, key: string): boolean | undefined {
  const re = new RegExp(`"${key}(?:\\\\)?"\\s*:\\s*(true|false)`, "i");
  const match = re.exec(html);
  if (!match) {
    return undefined;
  }
  return match[1].toLowerCase() === "true";
}

function extractErrorCode(html: string, finalUrl: string): string | undefined {
  const urlCode = /[?&]code=([^&]+)/i.exec(finalUrl)?.[1];
  if (urlCode) {
    return urlCode;
  }
  return getJsonString(html, "errorCode");
}

function classifyPageError(html: string, finalUrl: string): "offline" | string | null {
  const code = extractErrorCode(html, finalUrl);
  if (code) {
    if (
      code === "251" ||
      code === "252" ||
      code === "300" ||
      code === "325" ||
      code === "FILE_NOT_FOUND"
    ) {
      return "offline";
    }
    if (code === "258") {
      return "filefactory file requires a premium account";
    }
    if (code === "266") {
      return "download limit: retry later";
    }
    if (code === "257") {
      return "filefactory server load too high";
    }
    return `filefactory error ${code}`;
  }
  if (/[?&]type=rate_limit\b/i.test(finalUrl)) {
    return "download limit: retry later";
  }
  if (getJsonBool(html, "requiresPremium") === true) {
    return "filefactory file requires a premium account";
  }
  return null;
}

function extractMetadata(
  html: string,
  fid: string,
  slugFilename?: string,
): { filename: string; sizeBytes?: number } {
  const jsonName = getJsonString(html, "disp_filename");
  const htmlName =
    /class\s*=\s*["']file-name["'][^>]*>\s*([^<]+?)\s*</i.exec(html)?.[1] ??
    /id=["']file_name["'][^>]*>\s*<h2>([^<]+)<\/h2>/i.exec(html)?.[1];
  const filename =
    jsonName ?? (htmlName ? decodeHtmlEntities(htmlName).trim() : undefined) ?? slugFilename ?? fid;

  const jsonSize = getJsonNumber(html, "size");
  const htmlSize =
    /class\s*=\s*["']file-meta["'][^>]*id\s*=\s*["']file_info["'][^>]*>\s*([0-9.\s]+(?:KB|MB|GB|TB|B))/i.exec(
      html,
    )?.[1] ??
    /id=["']file_info["'][^>]*>\s*([0-9.\s]+(?:KB|MB|GB|TB|B))\s+uploaded/i.exec(html)?.[1];

  return {
    filename,
    sizeBytes: jsonSize ?? parseHumanSize(htmlSize),
  };
}

async function fetchFilePage(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | {
      found: true;
      html: string;
      finalUrl: string;
      fid: string;
      slugFilename?: string;
      isPreview: boolean;
      isTrafficShare: boolean;
    }
> {
  const parsed = parseUrl(url);
  if (!parsed) {
    return { found: false };
  }
  const pageUrl =
    parsed.isPreview || parsed.isTrafficShare
      ? url.replace(/^http:\/\//i, "https://")
      : `https://www.filefactory.com/file/${parsed.fid}`;
  const resp = await ctx.http.fetch(pageUrl, {
    headers: {
      "User-Agent": BROWSER_UA,
      Cookie: DEFAULT_COOKIES,
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filefactory returned HTTP ${resp.status}`);
  }
  const finalUrl = resp.finalUrl || pageUrl;
  const pageErr = classifyPageError(resp.text, finalUrl);
  if (pageErr === "offline") {
    return { found: false };
  }
  return {
    found: true,
    html: resp.text,
    finalUrl,
    ...parsed,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filefactory",
    name: "FileFactory",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMetadata(page.html, page.fid, page.slugFilename);
    return { state: "online", filename, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchFilePage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on filefactory");
    }
    const pageErr = classifyPageError(page.html, page.finalUrl);
    if (pageErr) {
      throw new Error(pageErr);
    }
    if (getJsonBool(page.html, "requiresPassword") === true) {
      throw new Error("filefactory file is password protected");
    }

    const { filename } = extractMetadata(page.html, page.fid, page.slugFilename);

    if (page.isTrafficShare) {
      const tsUrl =
        /id=["']download-premium["'][^>]*>\s*<a[^>]+href=["'](https?:\/\/[^"']+)["']/i.exec(
          page.html,
        )?.[1];
      if (tsUrl) {
        return { url: decodeHtmlEntities(tsUrl), filename };
      }
    }

    if (page.isPreview) {
      const previewUrl = /id=["']image_info_dl["'][^>]*href=["'](https?:\/\/[^"']+)["']/i.exec(
        page.html,
      )?.[1];
      if (previewUrl) {
        return { url: decodeHtmlEntities(previewUrl), filename };
      }
    }

    const slowHref = /data-href\s*=\s*["']([^"']+)["'][^>]*>\s*Slow Download/i.exec(page.html)?.[1];
    if (slowHref) {
      const delayStr = /countdown_clock["'][^>]*data-delay\s*=\s*["'](\d+)["']/i.exec(
        page.html,
      )?.[1];
      const delaySecs = delayStr ? Number.parseInt(delayStr, 10) : 60;
      if (Number.isFinite(delaySecs) && delaySecs > 0) {
        if (delaySecs > MAX_WAIT_SECS) {
          throw new Error("download limit: retry later");
        }
        await ctx.wait(delaySecs);
      }
      const resolved = resolveRelativeUrl(page.finalUrl, decodeHtmlEntities(slowHref));
      if (!resolved) {
        throw new Error("invalid filefactory download url");
      }
      return {
        url: resolved,
        filename,
        headers: { "User-Agent": BROWSER_UA, Referer: page.finalUrl },
      };
    }

    const requestToken = getJsonString(page.html, "requestToken");
    const payload: Record<string, string> = {
      hash: page.fid,
      type: "free",
    };
    if (requestToken) {
      payload.token = requestToken;
    }
    const apiResp = await ctx.http.fetch("https://www.filefactory.com/api/download/initiate", {
      method: "POST",
      headers: {
        "User-Agent": BROWSER_UA,
        "Content-Type": "application/json",
        Accept: "application/json",
        Referer: page.finalUrl,
        Cookie: DEFAULT_COOKIES,
      },
      body: JSON.stringify(payload),
    });
    if (isChallenge(apiResp)) {
      throw blockedError();
    }
    if (apiResp.status < 200 || apiResp.status >= 300) {
      throw new Error(`filefactory initiate API returned HTTP ${apiResp.status}`);
    }
    const data = parseJsonObject<InitiateResponse>(apiResp.text, "filefactory initiate API");
    const downloadUrl = data.url?.trim() || data.downloadUrl?.trim();
    if (!downloadUrl) {
      throw new Error(data.error || "filefactory download url not found");
    }
    return {
      url: downloadUrl,
      filename: data.filename?.trim() || filename,
      headers: { "User-Agent": BROWSER_UA, Referer: page.finalUrl },
    };
  },
});
