import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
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
    throw new Error(`badoinkvr returned HTTP ${resp.status}`);
  }
  return resp.text;
}

const URL_PATTERN =
  "^https?://(?:www\\.)?(badoinkvr\\.com|babevr\\.com|vrcosplayx\\.com|18vr\\.com)/[\\w\\-]+/([a-z0-9\\-_]+)-(\\d+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

// shortcut: free trailer only (full scenes need a premium login), add login when an account path is wanted.
async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  const m = URL_RE.exec(url);
  if (!m) {
    return { found: false };
  }
  const page = `https://${m[1].toLowerCase()}${splitOriginAndPath(url)?.path ?? "/"}`;
  const html = await getPage(ctx, page);
  if (!html) {
    return { found: false };
  }
  const sources = [
    ...html.matchAll(/<source[^<]*src="(https?:\/\/[^"]+)"[^<]*type="video\/mp4"/g),
  ].map((s) => decodeHtmlEntities(s[1]));
  const mediaUrl = sources.find((s) => s.includes("/trailer/")) ?? sources.at(-1);
  if (!mediaUrl) {
    return { found: false };
  }
  return {
    found: true,
    mediaUrl,
    filename: `${m[2].replaceAll("_", " ").trim()}.mp4`,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "badoinkvr",
    name: "BadoinkVR",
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
      throw new Error("media not found on badoinkvr");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
