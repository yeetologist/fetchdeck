import { decodeHtmlEntities, headerValue } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?zophar\\.net/download_file/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function parseDispositionFilename(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return star[1].trim().replace(/^"|"$/g, "");
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(header);
  const raw = (plain?.[1] ?? plain?.[2])?.trim();
  return raw ? decodeHtmlEntities(raw) : undefined;
}

function filenameFromUrl(url: string, fallback: string): string {
  const clean = url.split(/[?#]/)[0];
  const last = clean.slice(clean.lastIndexOf("/") + 1);
  if (!last || /^\d+$/.test(last)) {
    return fallback;
  }
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "zophar",
    name: "Zophar's Domain",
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
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`zophar returned HTTP ${resp.status}`);
    }
    const contentType = headerValue(resp.headers, "content-type") ?? "";
    if (/^text\/html\b/i.test(contentType)) {
      return { state: "offline" };
    }
    const filename =
      parseDispositionFilename(headerValue(resp.headers, "content-disposition")) ??
      filenameFromUrl(resp.finalUrl || url, fid);
    const lenRaw = headerValue(resp.headers, "content-length");
    const parsedLen = lenRaw ? Number.parseInt(lenRaw, 10) : Number.NaN;
    const sizeBytes = Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined;
    return {
      state: "online",
      filename,
      sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid zophar download url");
    }
    const fid = match[1];
    const resp = await ctx.http.fetch(url, { method: "HEAD" });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("file not found on zophar");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`zophar returned HTTP ${resp.status}`);
    }
    const contentType = headerValue(resp.headers, "content-type") ?? "";
    if (/^text\/html\b/i.test(contentType)) {
      throw new Error("file not found on zophar");
    }
    const finalUrl = resp.finalUrl || url;
    const filename =
      parseDispositionFilename(headerValue(resp.headers, "content-disposition")) ??
      filenameFromUrl(finalUrl, fid);
    return {
      url: finalUrl,
      filename,
    };
  },
});
