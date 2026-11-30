import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?imgbank\\.cz/image/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const DIRECT_RE = /rel="image_src"\s+href="(https?:\/\/[^"<>\s]+)"/i;
const OFFLINE_RE = /\bneexistuje\b|>404</i;

function filenameOf(directUrl: string): string | undefined {
  const segment = directUrl.split("/").pop()?.split("?")[0] ?? "";
  const decoded = decodeHtmlEntities(segment).trim();
  return decoded.length > 0 ? decoded : undefined;
}

type PageResult =
  | { readonly offline: true }
  | { readonly offline: false; readonly directUrl: string };

function parsePage(html: string): PageResult {
  const directUrl = DIRECT_RE.exec(html)?.[1];
  if (!directUrl) {
    return { offline: true };
  }
  return { offline: false, directUrl: decodeHtmlEntities(directUrl) };
}

export default defineHosterPlugin({
  manifest: {
    id: "imgbank",
    name: "imgbank.cz",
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
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imgbank returned HTTP ${resp.status}`);
    }
    const page = parsePage(resp.text);
    if (page.offline) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameOf(page.directUrl) };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("image not found on imgbank");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imgbank returned HTTP ${resp.status}`);
    }
    const page = parsePage(resp.text);
    if (page.offline) {
      throw new Error("imgbank page contained no full-size image");
    }
    return {
      url: page.directUrl,
      filename: filenameOf(page.directUrl),
      headers: { Referer: resp.finalUrl || url },
    };
  },
});
