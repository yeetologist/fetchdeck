import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:jumploads\\.com|goloady\\.com)/file/([A-Za-z0-9\\-_]+)(?:/[^?#]+)?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NAME_RE = /filename[^"]+"[^>]*>([^<]+)<\/h2>/i;
const SIZE_RE = /filesize[^"]*"[^>]*>([^<]+)<\/h2>/i;
const DIRECT_RE = /href="((?:https?:\/\/[^/"]+)?\/dl\/[^"]+)"/i;
const SERVER_RE = /(?:freeaccess|data-srv)\s*=\s*"([^"]+)"/i;
const TOKEN_RE = /(?:freetoken|data-dl)\s*=\s*"([^"]+)"/i;

interface PageInfo {
  readonly name?: string;
  readonly sizeBytes?: number;
}

function parseInfo(html: string): PageInfo {
  const name = NAME_RE.exec(html)?.[1];
  const size = SIZE_RE.exec(html)?.[1];
  return {
    name: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: size ? parseHumanSize(size) : undefined,
  };
}

function offlineReason(html: string): string | undefined {
  if (html.includes("The file you are trying to download is no longer available")) {
    return "file not found on jumploads";
  }
  if (html.includes("The file has been removed because of")) {
    return "file removed on jumploads";
  }
  if (html.includes("Content you have requested is Private")) {
    return "private content on jumploads";
  }
  return undefined;
}

function freeDownloadUrl(html: string): string | undefined {
  const direct = DIRECT_RE.exec(html)?.[1];
  if (direct) {
    return direct.startsWith("/") ? `https://www.jumploads.com${direct}` : direct;
  }
  const server = SERVER_RE.exec(html)?.[1];
  const token = TOKEN_RE.exec(html)?.[1];
  if (!server || !token || server === "dlsize") {
    return undefined;
  }
  return `${decodeURIComponent(server)}download.php?accesstoken=${token}`;
}

async function fetchPage(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "jumploads",
    name: "Jumploads",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await fetchPage(ctx, url);
    if (resp.status === 404 || resp.status === 410 || offlineReason(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`jumploads returned HTTP ${resp.status}`);
    }
    const info = parseInfo(resp.text);
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await fetchPage(ctx, url);
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on jumploads");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`jumploads returned HTTP ${resp.status}`);
    }
    const reason = offlineReason(resp.text);
    if (reason) {
      throw new Error(reason);
    }
    if (resp.text.includes('class="passwordLockedFile"')) {
      throw new Error("jumploads password protected files are unsupported");
    }
    const downloadUrl = freeDownloadUrl(resp.text);
    if (!downloadUrl) {
      throw new Error("jumploads download link not found");
    }
    const resolved = resolveRelativeUrl(url, downloadUrl);
    return { url: resolved ?? downloadUrl, filename: parseInfo(resp.text).name };
  },
});
