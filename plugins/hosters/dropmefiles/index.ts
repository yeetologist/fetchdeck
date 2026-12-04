import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = "dropmefiles\\.com\\.ua|dropmefiles\\.net|dropmefiles\\.top";
const URL_PATTERN = `^https?://(?:www\\.)?(?:${HOSTS})/(?:[a-z]{2}/)?([A-Za-z0-9]{3,})(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const HOST_RE = /^https?:\/\/(?:www\.)?([^/]+)/i;

const OFFLINE_RE = /assets\/images\/404\.png|>\s*File not found!\s*</i;

interface FilePage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly directUrl: string;
}

function contentUrl(url: string, fid: string): string | null {
  const host = HOST_RE.exec(url)?.[1];
  return host ? `https://${host}/en/${fid}` : null;
}

function parseFilePage(html: string, fid: string): FilePage {
  const rawName =
    /"Download file ([^"]+)";/i.exec(html)?.[1] ?? /document\.title = "([^"]+)/i.exec(html)?.[1];
  const rawSize = /<\/div><\/td><td style="font-size:70%;">([^<"]+)<\/td>/i.exec(html)?.[1];
  const directUrl = /class="hidden-link"[^>]*data-link="(https?:\/\/[^"]+)"/i.exec(html)?.[1];
  if (!directUrl) {
    throw new Error("dropmefiles download link not found");
  }
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
    directUrl: decodeHtmlEntities(directUrl),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "dropmefiles",
    name: "DropMeFiles",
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
    const pageUrl = contentUrl(url, fid);
    if (!pageUrl) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropmefiles returned HTTP ${resp.status}`);
    }
    const meta = parseFilePage(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid dropmefiles url");
    }
    const fid = match[1];
    const pageUrl = contentUrl(url, fid);
    if (!pageUrl) {
      throw new Error("invalid dropmefiles host");
    }
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on dropmefiles");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropmefiles returned HTTP ${resp.status}`);
    }
    if (/name="pass"/i.test(resp.text)) {
      throw new Error("dropmefiles links with passwords are not supported");
    }
    const meta = parseFilePage(resp.text, fid);
    return {
      url: meta.directUrl,
      filename: meta.filename,
      headers: { Referer: resp.finalUrl || pageUrl },
    };
  },
});
