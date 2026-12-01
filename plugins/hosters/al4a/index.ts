import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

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
    throw new Error(`al4a returned HTTP ${resp.status}`);
  }
  return resp.text;
}

const URL_PATTERN =
  "^https?://(?:www\\.)?al4a\\.com/video/([a-z0-9\\-]+)-(\\d+)\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

// shortcut: /embed/<id> links are not handled, add them if they show up in the wild.
async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const page = `https://www.al4a.com/video/${m[1]}-${m[2]}.html`;
  const html = await getPage(ctx, page);
  const raw =
    html &&
    (/<source src="(https?:\/\/[^"]+)" type=["']video\/(?:mp4|flv)/.exec(html)?.[1] ??
      /property="og:video" content="(http[^"]+)"/.exec(html)?.[1]);
  if (!(html && raw)) {
    return { found: false };
  }
  const rawTitle = /property="og:title" content="([^"]+)"/.exec(html)?.[1];
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || m[1].replaceAll("-", " ");
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(raw),
    filename: `${title}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "al4a",
    name: "AL4A",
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
      throw new Error("media not found on al4a");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
