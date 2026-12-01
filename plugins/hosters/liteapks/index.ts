import { decodeHtmlEntities } from "../../lib/common.ts";
import { base64ToBytes, bytesToBase64 } from "../../lib/mega.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?liteapks\\.com/download/([\\w\\-]+)/(\\d+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TOKEN_TTL_SECONDS = 3 * 3600;

function b64(text: string): string {
  return bytesToBase64(Uint8Array.from(text, (c) => c.charCodeAt(0)));
}

async function fetchInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string }> {
  if (!URL_RE.test(url)) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`liteapks returned HTTP ${resp.status}`);
  }
  let mediaUrl = /href="(https?:\/\/[^"]+)" download>/.exec(resp.text)?.[1];
  if (!mediaUrl) {
    const encoded = /data-link="(aHR0[^"]+)/.exec(resp.text)?.[1];
    if (encoded) {
      // shortcut: ASCII-only decode, non-ASCII bytes in a file name would come out garbled
      mediaUrl = String.fromCharCode(...base64ToBytes(encoded));
      if (!mediaUrl.includes("?")) {
        // Same expiring token the site's own script appends.
        const ttl = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
        mediaUrl += `?token=${b64(b64(String(ttl)))}`;
      }
    }
  }
  if (!mediaUrl) {
    return { found: false };
  }
  mediaUrl = decodeHtmlEntities(mediaUrl);
  const last = decodeURIComponent(/\/([^/?#]+)(?:[?#].*)?$/.exec(mediaUrl)?.[1] ?? "");
  return { found: true, mediaUrl, filename: last || "download.apk" };
}

export default defineHosterPlugin({
  manifest: {
    id: "liteapks",
    name: "LiteAPKs",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchInfo(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchInfo(ctx, url);
    if (!info.found) {
      throw new Error("download not found on liteapks");
    }
    return { url: info.mediaUrl, filename: info.filename, headers: { Referer: url } };
  },
});
