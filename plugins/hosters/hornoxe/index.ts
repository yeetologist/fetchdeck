import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

type Media = { found: false } | { found: true; mediaUrl: string; filename: string; page: string };

async function getPage(
  ctx: HostContext,
  url: string,
  cookie?: string,
): Promise<string | undefined> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hornoxe returned HTTP ${resp.status}`);
  }
  return resp.text;
}

// shortcut: video posts only; picdump/gifdump image galleries are not crawled.
const URL_PATTERN = "^https?://(?:www\\.)?hornoxe\\.com/[a-z0-9-]+/?$";
// Category and index paths share the post URL shape.
const URL_RE =
  /^https?:\/\/(?:www\.)?hornoxe\.com\/(?!(?:picdumps|sonstiges|eigener-content|comics-cartoons|amazon|witze|fun-clips|fun-bilder|sexy|kurzfilme|bastelstunde|games|fun-links|natur-technik|feed|shop|category|images|page)\/?$)[a-z0-9-]+\/?$/i;

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  if (!URL_RE.test(url)) {
    return { found: false };
  }
  const html = await getPage(ctx, url);
  const mediaUrl = html && /src="(https?:\/\/videos\.hornoxe\.com\/[^"?]+\.mp4)/.exec(html)?.[1];
  if (!(html && mediaUrl)) {
    return { found: false };
  }
  const rawTitle = /og:title" content="([^"]+)"/.exec(html)?.[1];
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || "hornoxe";
  return { found: true, mediaUrl, filename: `${title}.mp4`, page: url };
}

export default defineHosterPlugin({
  manifest: {
    id: "hornoxe",
    name: "Hornoxe",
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
      throw new Error("media not found on hornoxe");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
