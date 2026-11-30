import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = "(?:emload\\.(?:com|al)|wdupload\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(?:v2/)?file/([A-Za-z0-9_-]+)(?:/[^?#]*)?(?:[?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE =
  />\s*The file you are trying to download is no longer available|>\s*The file has been removed because/i;

interface FileMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): FileMeta {
  const rawName = /filename wordwrap"[^>]*>([^<]+)</i.exec(html)?.[1];
  const rawSize = /filesize"[^>]*>([^<]+)</i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize ? decodeHtmlEntities(rawSize) : undefined),
  };
}

function isPremiumOnly(html: string): boolean {
  const raw = /premium_only_files"\s*:\s*"([^"]*)"/i.exec(html)?.[1];
  if (!raw) {
    return false;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed !== "[]";
}

export default defineHosterPlugin({
  manifest: {
    id: "emload",
    name: "Emload",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`emload returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid emload url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on emload");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`emload returned HTTP ${resp.status}`);
    }
    if (isPremiumOnly(resp.text)) {
      throw new Error("emload file requires a premium account");
    }

    const server =
      /freeaccess="(http[^"]+)"/i.exec(resp.text)?.[1] ??
      /data-srv="(http[^"]+)"/i.exec(resp.text)?.[1];
    const token =
      /freetoken="([^"]+)"/i.exec(resp.text)?.[1] ?? /data-dl="([^"]+)"/i.exec(resp.text)?.[1];
    if (!server || !token) {
      throw new Error("emload free download data not found");
    }

    const base = decodeHtmlEntities(server);
    const downloadUrl = `${base.endsWith("/") ? base : `${base}/`}download.php?accesstoken=${encodeURIComponent(
      decodeHtmlEntities(token),
    )}`;
    return {
      url: downloadUrl,
      filename: extractMeta(resp.text, fid).filename,
      headers: { Referer: url },
    };
  },
});
