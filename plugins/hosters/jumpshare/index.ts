import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?jumpshare\\.com/(?:share|s|v)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function fetchJumpsharePage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; html: string; finalUrl: string; fileId: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fileId = match[1];
  const resp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"), {
    headers: { "User-Agent": BROWSER_UA },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*File Not Found\s*<\/h1>/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`jumpshare returned HTTP ${resp.status}`);
  }
  return { found: true, html: resp.text, finalUrl: resp.finalUrl || url, fileId };
}

function extractMeta(html: string, fileId: string): { filename?: string; sizeBytes?: number } {
  const escaped = escapeRegExp(fileId);
  const nameMatch = new RegExp(
    `<li[^>]*data-id=["']${escaped}["'][^>]*data-gridname=["']([^"']+)["']`,
    "i",
  ).exec(html);
  const sizeMatch = new RegExp(
    `<li[^>]*data-id=["']${escaped}["'][^>]*data-size=["'](\\d+)["']`,
    "i",
  ).exec(html);
  const rawSize = sizeMatch ? Number.parseInt(sizeMatch[1], 10) : undefined;
  return {
    filename: nameMatch ? decodeHtmlEntities(nameMatch[1]).trim() || undefined : undefined,
    sizeBytes:
      rawSize !== undefined && Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "jumpshare",
    name: "Jumpshare",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const page = await fetchJumpsharePage(ctx, url);
    if (!page.found) {
      return { state: "offline" };
    }
    const { filename, sizeBytes } = extractMeta(page.html, page.fileId);
    return {
      state: "online",
      filename: filename ?? page.fileId,
      sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await fetchJumpsharePage(ctx, url);
    if (!page.found) {
      throw new Error("file not found on jumpshare");
    }
    const { filename } = extractMeta(page.html, page.fileId);
    const dlMatch = /"(https?:\/\/[^/"]+\.jumpshare\.com\/download\/[^"]+)"/i.exec(page.html);
    if (!dlMatch) {
      throw new Error("jumpshare download url not found");
    }
    return {
      url: decodeHtmlEntities(dlMatch[1]),
      filename: filename ?? page.fileId,
      headers: {
        "User-Agent": BROWSER_UA,
        Referer: page.finalUrl,
      },
    };
  },
});
