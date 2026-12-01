import {
  decodeHtmlEntities,
  parseHumanSize,
  resolveRelativeUrl,
  splitOriginAndPath,
} from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const WATCH_RE =
  /^https?:\/\/(?:www\.)?(?:yourupload\.com|yucache\.net)\/(?:watch|embed)\/([A-Za-z0-9]+)/i;
const FILE_RE = /^https?:\/\/(?:www\.)?(?:yourupload\.com|yucache\.net)\/download\?file=(\d+)/i;

interface PageInfo {
  readonly found: boolean;
  readonly text: string;
  readonly url: string;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractId(url: string, pattern: RegExp): string | null {
  return pattern.exec(url)?.[1] ?? null;
}

/** `safeName` always appends the extension, so drop one the page already gave us. */
function fileName(raw: string | undefined, fallback: string): string {
  return safeName((raw ?? "").trim().replace(/\.mp4$/i, ""), fallback, ".mp4");
}

async function fetchPage(ctx: HostContext, url: string): Promise<PageInfo> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false, text: "", url: resp.finalUrl };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`yourupload page returned HTTP ${resp.status}`);
  }
  return { found: true, text: resp.text, url: resp.finalUrl };
}

async function readInfo(ctx: HostContext, url: string): Promise<PageInfo> {
  const fileId = extractId(url, FILE_RE);
  if (fileId) {
    const page = await fetchPage(ctx, url);
    if (!page.found) {
      return page;
    }
    const raw = /<h1>Download ([^<>"]+)<\/h1>/i.exec(page.text)?.[1];
    return { ...page, filename: raw ? decodeHtmlEntities(raw.trim()) : undefined };
  }
  const watchId = extractId(url, WATCH_RE);
  if (!watchId) {
    throw new Error("invalid yourupload url");
  }
  const origin = splitOriginAndPath(url)?.origin ?? "https://www.yourupload.com";
  const page = await fetchPage(ctx, `${origin}/watch/${watchId}`);
  if (!page.found) {
    return page;
  }
  const rawName = /class="container"[^>]*>\s*<h1>([^<]+)<\/h1>/i.exec(page.text)?.[1];
  const rawSize = /Size\s*<\/td>\s*<td>([^<]+)<\/td>/i.exec(page.text)?.[1];
  return {
    ...page,
    filename: rawName ? decodeHtmlEntities(rawName.trim()) : undefined,
    sizeBytes: parseHumanSize(rawSize),
  };
}

async function readDownloadUrl(ctx: HostContext, page: PageInfo): Promise<string | null> {
  const fileId = /\/download\?file=\d+/i.exec(page.text)?.[0];
  let downloadPage = page;
  if (!FILE_RE.test(page.url) && fileId) {
    downloadPage = await fetchPage(ctx, resolveRelativeUrl(page.url, fileId) ?? fileId);
    if (!downloadPage.found) {
      throw new Error("yourupload download page not found");
    }
  }
  const raw = decodeHtmlEntities(
    /data-url="(\/download\?[^"]+)"/i.exec(downloadPage.text)?.[1] ?? "",
  );
  return raw ? (resolveRelativeUrl(downloadPage.url, raw) ?? raw) : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "yourupload",
    name: "YourUpload",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?(?:yourupload\\.com|yucache\\.net)/(?:watch|embed)/[A-Za-z0-9]+",
      "^https?://(?:www\\.)?(?:yourupload\\.com|yucache\\.net)/download\\?file=\\d+",
    ],
  },

  canHandle(url: string): boolean {
    return WATCH_RE.test(url) || FILE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await readInfo(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const fallback = extractId(url, FILE_RE) ?? extractId(url, WATCH_RE) ?? "video";
    return {
      state: "online",
      filename: fileName(page.filename, fallback),
      sizeBytes: page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await readInfo(ctx, url);
    if (!page.found) {
      throw new Error("yourupload file not found");
    }
    const downloadUrl = await readDownloadUrl(ctx, page);
    if (!downloadUrl) {
      throw new Error("yourupload has no download link");
    }
    const fallback = extractId(url, FILE_RE) ?? extractId(url, WATCH_RE) ?? "video";
    return { url: downloadUrl, filename: fileName(page.filename, fallback) };
  },
});
