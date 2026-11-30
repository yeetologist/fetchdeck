import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?filebig\\.net/files/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE = />\s*File not found\s*<|>\s*File has been deleted/i;

interface FilePage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly token?: string;
}

function parsePage(html: string, fid: string): FilePage {
  const rawName =
    /<p>File: <strong>([^<"]*?)<\/strong>/i.exec(html)?.[1] ??
    /<title>Download ([^<"]*?) file<\/title>/i.exec(html)?.[1];
  const rawSize = /Size: <strong>(\d+)<\/strong> bytes<\/p>/i.exec(html)?.[1];
  const token = /type="hidden" name="t" value="([^<"]*?)"/i.exec(html)?.[1];
  const size = rawSize ? Number.parseInt(rawSize, 10) : undefined;
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: Number.isFinite(size) && (size ?? 0) > 0 ? size : undefined,
    token,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filebig",
    name: "FileBig",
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
    const pageUrl = `https://www.filebig.net/files/${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filebig.net returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid filebig.net url");
    }
    const fid = match[1];
    const pageUrl = `https://www.filebig.net/files/${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on filebig.net");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filebig.net returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    if (!meta.token) {
      throw new Error("filebig.net download token not found");
    }
    return {
      url: `https://www.filebig.net/files/${fid}?t=${encodeURIComponent(meta.token)}`,
      filename: meta.filename,
      headers: { Referer: resp.finalUrl || pageUrl },
    };
  },
});
