import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

// Direct photo page: `photos.google.com/share/<id>/photo/<photoId>?key=<key>`.
// Replay-only: the live page shape requires a public share link.
const URL_PATTERN =
  "^https?://photos\\.google\\.com/share/[A-Za-z0-9\\-_]+/photo/[A-Za-z0-9\\-_]+\\?key=[A-Za-z0-9\\-_]+$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const VIDEO_URL_RE = /(https?:\/\/video\.googleusercontent\.com\/[A-Za-z0-9\-_]+)/i;
const VIDEO_DL_RE = /(https?:\/\/video-downloads\.googleusercontent\.com\/[A-Za-z0-9\-_]+)/i;
const IMAGE_URL_RE = /2\][\s]*,"(https?:\/\/[^"]+)"/;
const IMAGE_PW_RE = /"(https:\/\/[^<>"]+\/pw\/[^<>"]+)"/;
const IMAGE_DATA_URL_RE = /data-url="(https:\/\/[^"]+)"/;
const WIDTH_RE = /data-width="(\d+)"/;
const HEIGHT_RE = /data-height="(\d+)"/;

function filenameFromId(url: string): string {
  const m = /\/photo\/([A-Za-z0-9\-_]+)\?/i.exec(url);
  return (m?.[1] ?? "photo").replace(/-/g, " ");
}

function extractDirectLink(html: string, isVideo: boolean): string | undefined {
  if (isVideo) {
    return VIDEO_URL_RE.exec(html)?.[1] ?? VIDEO_DL_RE.exec(html)?.[1];
  }
  // Photos: try the structured JSON-like string first, then /pw/ links, then data-url
  const image2 = IMAGE_URL_RE.exec(html)?.[1];
  if (image2) {
    return image2;
  }
  let pw = IMAGE_PW_RE.exec(html)?.[1];
  if (pw) {
    // Append dimensions for highest resolution
    const w = WIDTH_RE.exec(html)?.[1];
    const h = HEIGHT_RE.exec(html)?.[1];
    if (w && h) {
      pw += `=w${w}-h${h}-no?authuser=0`;
    }
    return pw;
  }
  return IMAGE_DATA_URL_RE.exec(html)?.[1];
}

export default defineHosterPlugin({
  manifest: {
    id: "photos-google-file",
    name: "Google Photos (host)",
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
      throw new Error(`google photos returned HTTP ${resp.status}`);
    }
    const isVideo = /data-isvideo="true"/i.test(resp.text);
    const directLink = extractDirectLink(resp.text, isVideo);
    if (!directLink) {
      return { state: "offline" };
    }
    return { state: "online", filename: filenameFromId(url) };
  },

  async resolveDownload(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("photo not found on google photos");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`google photos returned HTTP ${resp.status}`);
    }
    const isVideo = /data-isvideo="true"/i.test(resp.text);
    const directLink = extractDirectLink(resp.text, isVideo);
    if (!directLink) {
      throw new Error("google photos direct link not found");
    }
    return {
      url: decodeHtmlEntities(directLink),
      filename: filenameFromId(url),
      headers: { Referer: resp.finalUrl || url },
    };
  },
});
