import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// The site moved from porncide.online to porncide.art; the old domain redirects.
const URL_PATTERN =
  "^https?://(?:www\\.)?porncide\\.(?:online|art)/video/[a-z0-9]+/video/[^/?#]+(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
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
    throw new Error(`porncide returned HTTP ${resp.status}`);
  }
  const src = /var src_d\s*=\s*"([^"]+)"/.exec(resp.text)?.[1];
  if (!src) {
    return { found: false };
  }
  const origin = /^https?:\/\/[^/]+/.exec(resp.finalUrl)?.[0] ?? "https://porncide.art";
  const rawTitle = /class\s*=\s*"title"[^>]*>\s*([^<]*?)\s*</.exec(resp.text)?.[1];
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || "video";
  // shortcut: the "/0" endpoint redirects to the mp4 (needs the Referer); only the default quality is used.
  return {
    found: true,
    mediaUrl: `${origin}${src}/0`,
    filename: `${title}.mp4`,
    page: resp.finalUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "porncide",
    name: "Porncide",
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
      throw new Error("media not found on porncide");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
