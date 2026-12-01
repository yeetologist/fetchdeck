import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

// shortcut: video pages only; the old image-gallery pages (/<id>/<id>.html) are not handled.
const URL_PATTERN =
  "^https?://(?:www\\.)?pornhost\\.com/(?:embed/)?(\\d+)(?:/video/[\\w\\-]+)?/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string; page: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const page = url.replace("/embed/", "/");
  const resp = await ctx.http.fetch(page);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pornhost returned HTTP ${resp.status}`);
  }
  // Deleted videos still return 200 but lack the report button.
  if (!resp.text.includes('class="report button"') || /gallery not found/i.test(resp.text)) {
    return { found: false };
  }
  // The page also carries a third-party demo clip; the real file is on pornhost's own CDN.
  const rawMedia =
    /<source src="(https?:\/\/[^"]*pornhost\.com\/[^"]+)" type="video\/mp4"/i.exec(
      resp.text,
    )?.[1] ?? /class="download button"[^>]*href="(https[^"]+)/i.exec(resp.text)?.[1];
  if (!rawMedia) {
    return { found: false };
  }
  const rawTitle = /class="video-title"[^>]*>([^<]+)<\/h1>/.exec(resp.text)?.[1];
  const title = (rawTitle && decodeHtmlEntities(rawTitle).trim()) || match[1];
  return { found: true, mediaUrl: decodeHtmlEntities(rawMedia), filename: `${title}.mp4`, page };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornhost",
    name: "Pornhost",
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
      throw new Error("media not found on pornhost");
    }
    return { url: info.mediaUrl, filename: info.filename, headers: { Referer: info.page } };
  },
});
