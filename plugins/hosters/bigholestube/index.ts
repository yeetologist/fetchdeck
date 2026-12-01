import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?bigholestube\\.com/([a-z0-9\\-_]+)/(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

type Media = { found: false } | { found: true; mediaUrl: string; filename: string };

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const slug = URL_RE.exec(url)?.[1];
  if (!slug) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(url, {
    headers: { Cookie: "ageCookieRemember=1" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bigholestube returned HTTP ${resp.status}`);
  }
  // Category, model and photo pages share the URL shape but carry no <video> source.
  const mediaUrl = /type="video\/[^<>"]+" src="(http[^<>"]*?)"/.exec(resp.text)?.[1];
  if (!mediaUrl) {
    return { found: false };
  }
  const title = /<meta property="og:title" content="([^"]+)"/.exec(resp.text)?.[1];
  // og:title arrives double-escaped ("&amp;amp;").
  const name = title
    ? decodeHtmlEntities(decodeHtmlEntities(title)).trim()
    : slug.replaceAll("-", " ");
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl).replace(/\?_=\d+$/, ""),
    filename: `${name}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "bigholestube",
    name: "BigHolesTube",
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
      throw new Error("media not found on bigholestube");
    }
    return { url: info.mediaUrl, filename: info.filename };
  },
});
