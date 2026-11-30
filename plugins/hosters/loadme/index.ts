import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?loadme\\.cc/file/([a-fA-F0-9]{20})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NAME_RE = /File name:?\s*<\/strong>\s*([^<]+)</i;
const SIZE_RE = /Size:?\s*<\/strong>\s*([^<]+)</i;
const DOWNLOAD_RE = /(\/download\/[a-fA-F0-9]{20})/;
const PAID_RE =
  /File price:|Get access to this file for only|This file is available only for|This file is a part of a bundle/i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
  readonly downloadPath?: string;
  readonly paid: boolean;
}

function parsePage(html: string): PageMeta {
  const rawName = NAME_RE.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() || undefined : undefined,
    sizeBytes: parseHumanSize(SIZE_RE.exec(html)?.[1]),
    downloadPath: DOWNLOAD_RE.exec(html)?.[1],
    paid: PAID_RE.test(html),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "loadme",
    name: "Loadme",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`loadme returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text);
    if (!meta.filename && !meta.downloadPath && !meta.paid) {
      return { state: "offline" };
    }
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on loadme");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`loadme returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text);
    if (!meta.downloadPath) {
      if (meta.paid) {
        throw new Error("loadme file must be bought before download");
      }
      throw new Error("loadme download link not found");
    }
    const pageUrl = resp.finalUrl || url;
    const resolved = resolveRelativeUrl(pageUrl, meta.downloadPath);
    if (!resolved) {
      throw new Error("invalid loadme download link");
    }
    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: pageUrl },
    };
  },
});
