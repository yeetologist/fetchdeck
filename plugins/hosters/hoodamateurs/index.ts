import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.|m\\.)?hoodamateurs\\.com/(\\d+)/[\\w\\-]+/?(?:[/?#].*)?$";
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
    throw new Error(`hoodamateurs returned HTTP ${resp.status}`);
  }
  return resp.text;
}

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    return { found: false };
  }
  const config = await getPage(ctx, `https://www.hoodamateurs.com/misc/nuevo/config.php?id=${fid}`);
  const mediaUrl = config && /<file>(?:<!\[CDATA\[)?(https?:\/\/[^<\]]+)/.exec(config)?.[1];
  if (!(config && mediaUrl)) {
    return { found: false };
  }
  const rawTitle = /<title>(?:<!\[CDATA\[)?([^<\]]+)/.exec(config)?.[1];
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || fid;
  return {
    found: true,
    mediaUrl,
    filename: `${title}.mp4`,
    page: `https://www.hoodamateurs.com/${fid}/`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "hoodamateurs",
    name: "HoodAmateurs",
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
      throw new Error("media not found on hoodamateurs");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
