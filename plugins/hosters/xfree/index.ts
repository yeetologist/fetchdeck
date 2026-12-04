import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?xfree\\.com/video\\?id=(\\d+)(?:[&#].*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchMedia(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; mediaUrl: string; filename: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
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
    throw new Error(`xfree returned HTTP ${resp.status}`);
  }
  if (/mimeType:"audio/.test(resp.text)) {
    throw new Error("unsupported media type: audio with images");
  }
  const meta = (property: string): string | undefined =>
    ctx.html.select(resp.text, `meta[property="${property}"]`)[0]?.attrs.content?.trim();
  const rawMedia = meta("og:video");
  if (!rawMedia) {
    return { found: false };
  }
  const title = decodeHtmlEntities(meta("og:title") ?? "")
    .replace(/\s+On xfree\.com.*$/i, "")
    .trim();
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(rawMedia),
    filename: `${title || match[1]}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "xfree",
    name: "xfree",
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
      throw new Error("media not found on xfree");
    }
    return { url: info.mediaUrl, filename: info.filename, headers: { Referer: url } };
  },
});
