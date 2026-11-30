import { decodeHtmlEntities, parseHumanSize, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?filemirage\\.com/file/([A-Za-z0-9]{8})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FilePage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly directPath?: string;
}

function parsePage(html: string, fid: string): FilePage {
  const rawName = /class="d-block"(?! mt-4)[^>]*>([^<]+)<\/span>/i.exec(html)?.[1];
  const rawSize = /class="d-block mt-4">\((\d+(?:\.\d+)? [^<]+)\)<\/span>/i.exec(html)?.[1];
  const directPath = /(\/file\/direct\/[a-f0-9-]+)/i.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() : fid,
    sizeBytes: parseHumanSize(rawSize),
    directPath,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filemirage",
    name: "FileMirage",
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
    const pageUrl = `https://filemirage.com/file/${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filemirage.com returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid filemirage.com url");
    }
    const fid = match[1];
    const pageUrl = `https://filemirage.com/file/${fid}`;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on filemirage.com");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filemirage.com returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text, fid);
    if (!meta.directPath) {
      throw new Error("filemirage.com download link not found");
    }
    const currentUrl = resp.finalUrl || pageUrl;
    const resolved = resolveRelativeUrl(currentUrl, decodeHtmlEntities(meta.directPath));
    if (!resolved) {
      throw new Error("invalid filemirage.com download link");
    }
    return {
      url: resolved,
      filename: meta.filename,
      headers: { Referer: currentUrl },
    };
  },
});
