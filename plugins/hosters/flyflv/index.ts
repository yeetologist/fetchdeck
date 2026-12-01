import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?flyflv\\.com/movies/(?:player/)?(\\d+)(?:/[\\w\\-]*)?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

type Media = { found: false } | { found: true; mediaUrl: string; filename: string; page: string };

async function getPage(ctx: HostContext, url: string): Promise<string | undefined> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`flyflv returned HTTP ${resp.status}`);
  }
  return resp.text;
}

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    return { found: false };
  }
  const page = `https://www.flyflv.com/movies/${fid}`;
  const html = await getPage(ctx, page);
  // shortcut: media URLs are bound to the client IP and expire, resolve right before downloading.
  // The first <source> is the highest quality; fileUrl is the default player stream.
  const raw =
    html &&
    (/<source src=['"]([^'"]+)['"]/.exec(html)?.[1] ??
      /var fileUrl\s*=\s*"([^"]+)"/.exec(html)?.[1]);
  if (!(html && raw)) {
    return { found: false };
  }
  const rawTitle = /<h1 itemprop="name">([^<]+)<\/h1>/.exec(html)?.[1];
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || fid;
  const mediaUrl = decodeHtmlEntities(raw);
  return {
    found: true,
    mediaUrl: mediaUrl.startsWith("//") ? `https:${mediaUrl}` : mediaUrl,
    filename: `${title}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "flyflv",
    name: "Flyflv",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("media not found on flyflv");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
