import { decodeHtmlEntities, resolveRelativeUrl, splitOriginAndPath } from "../../lib/common.ts";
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
    throw new Error(`milfzr returned HTTP ${resp.status}`);
  }
  return resp.text;
}

const URL_PATTERN =
  "^https?://(?:www\\.)?milfzr\\.com/(?:\\?p=\\d+|[A-Za-z0-9\\-%]+/?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  if (!URL_RE.test(url)) {
    return { found: false };
  }
  const html = await getPage(ctx, url);
  const raw =
    html &&
    (/"contentUrl"\s*:\s*"([^"]+\.mp4[^"]*)"/.exec(html)?.[1] ??
      /<source src="([^"]+)" type="video\/mp4"/.exec(html)?.[1]);
  const mediaUrl = raw && resolveRelativeUrl("https://milfzr.com/", decodeHtmlEntities(raw));
  if (!(html && mediaUrl)) {
    return { found: false };
  }
  const rawTitle = /<h1 class="(?:watch|entry)-title"[^>]*>([^<]+)<\/h1>/.exec(html)?.[1];
  const slug = (splitOriginAndPath(url)?.path ?? "").replaceAll("/", "");
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || slug || "milfzr";
  return { found: true, mediaUrl, filename: `${title}.mp4`, page: url };
}

export default defineHosterPlugin({
  manifest: {
    id: "milfzr",
    name: "Milfzr",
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
      throw new Error("media not found on milfzr");
    }
    return {
      url: info.mediaUrl,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
