import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?gloria\\.tv/(?:media|video|post|share)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchGloriaTv(
  ctx: HostContext,
  url: string,
  mediaId: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || /class=["']missing["']/i.test(resp.text)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gloria.tv returned HTTP ${resp.status}`);
  }

  const videoUrl =
    /"(https?:\/\/[a-z0-9.-]+\.gloria\.tv\/[a-z0-9-]+\/mediafile[^<>"]*)"/i.exec(resp.text)?.[1] ??
    /type=["']video\/mp4[^"']*["'][^>]*src=["'](https?:\/\/[^<>"]+)["']/i.exec(resp.text)?.[1] ??
    ctx.html.select(resp.text, 'source[type*="video/mp4"][src]')[0]?.attrs.src;

  const audioMatch = /(mp3|m4a):'(https?:[^<>']*)'/i.exec(resp.text);
  let mediaUrl: string | undefined;
  let ext = "mp4";
  if (videoUrl) {
    mediaUrl = decodeHtmlEntities(videoUrl).trim();
  } else if (audioMatch) {
    ext = audioMatch[1].toLowerCase();
    mediaUrl = decodeHtmlEntities(audioMatch[2].replace(/\\/g, "")).trim();
  }
  if (!mediaUrl) {
    return { found: false };
  }

  const ogTitle = ctx.html.select(resp.text, 'meta[property="og:title"][content]')[0]?.attrs
    .content;
  const pageTitle = ctx.html.select(resp.text, "title")[0]?.text;
  const rawTitle = (ogTitle || pageTitle || mediaId).trim();
  const title = decodeHtmlEntities(rawTitle).trim() || mediaId;

  return {
    found: true,
    mediaUrl,
    filename: `${title}.${ext}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "gloriatv",
    name: "Gloria.tv",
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
    const result = await fetchGloriaTv(ctx, url, match[1]);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid gloria.tv url");
    }
    const result = await fetchGloriaTv(ctx, url, match[1]);
    if (!result.found) {
      throw new Error("media not found on gloria.tv");
    }
    return {
      url: result.mediaUrl,
      filename: result.filename,
    };
  },
});
