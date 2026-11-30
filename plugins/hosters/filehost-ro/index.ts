import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?filehost\\.ro/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TITLE_RE = /<title>Download ([^<>"]*?)<\/title>/i;
const SIZE_RE = /<br>([^<"]*?), \d+ download-uri/i;
const DOWNLOAD_RE = /"(https?:\/\/[^/"]+\.filehost\.ro\/download\/[^<"]*?)"/i;

type PageInfo =
  | { readonly state: "offline" }
  | { readonly state: "auth-required" }
  | { readonly state: "online"; name?: string; sizeBytes?: number; downloadUrl: string };

function parsePage(html: string): PageInfo {
  if (html.includes("Acest fisier nu exista in baza de date")) {
    return { state: "offline" };
  }
  const downloadUrl = DOWNLOAD_RE.exec(html)?.[1];
  if (!downloadUrl) {
    return { state: "auth-required" };
  }
  const name = TITLE_RE.exec(html)?.[1];
  const size = SIZE_RE.exec(html)?.[1];
  return {
    state: "online",
    name: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: size ? parseHumanSize(size) : undefined,
    downloadUrl: decodeHtmlEntities(downloadUrl),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filehost-ro",
    name: "FileHost.ro",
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
      throw new Error(`filehost.ro returned HTTP ${resp.status}`);
    }
    const info = parsePage(resp.text);
    if (info.state === "offline") {
      return { state: "offline" };
    }
    if (info.state === "auth-required") {
      return { state: "unknown" };
    }
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on filehost.ro");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filehost.ro returned HTTP ${resp.status}`);
    }
    const info = parsePage(resp.text);
    if (info.state === "offline") {
      throw new Error("file not found on filehost.ro");
    }
    if (info.state === "auth-required") {
      throw new Error("filehost.ro requires a login for this file");
    }
    return { url: info.downloadUrl, filename: info.name };
  },
});
