import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:pornziz\\.com/video/[a-z0-9\\-]+-\\d+\\.html|(?:xnhub|vidxporn)\\.com/(?:video/[a-z0-9\\-]+-\\d+\\.html|embed/\\d+))";
const URL_RE = new RegExp(URL_PATTERN, "i");
const SOURCE_RE = /<source src="(https?[^<>"]+)"/;

async function page(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pornziz returned HTTP ${resp.status}`);
  }
  return resp;
}

async function fetchVideo(ctx: HostContext, url: string) {
  const resp = await page(ctx, url);
  if (!resp) {
    return null;
  }
  const og = /<meta property="og:title" content="([^<>"]+)">/.exec(resp.text)?.[1];
  const fallback = /\/([^/]+?)(?:\.html)?$/.exec(url)?.[1] ?? "video";
  const title = og ? decodeHtmlEntities(og).trim() : fallback;
  let src = SOURCE_RE.exec(resp.text)?.[1];
  let referer = resp.finalUrl || url;
  if (!src) {
    // The player is usually an iframe to a sister tube that serves a plain <source>.
    const iframe = /<iframe[^<>]+src="([^<>"]+)"[^<>]+allowfullscreen/.exec(resp.text)?.[1];
    if (!iframe) {
      throw new Error("pornziz: no player found");
    }
    const embedUrl = resolveRelativeUrl(referer, decodeHtmlEntities(iframe));
    const embed = embedUrl ? await page(ctx, embedUrl) : null;
    if (!embed || /Invalid Video ID/.test(embed.text)) {
      return null;
    }
    src = SOURCE_RE.exec(embed.text)?.[1];
    referer = embed.finalUrl || embedUrl || referer;
  }
  if (!src) {
    throw new Error("pornziz: no video source");
  }
  return { url: decodeHtmlEntities(src), filename: `${title}.mp4`, referer };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornziz",
    name: "PornZiz / XnHub / VidXPorn",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchVideo(ctx, url);
    return info ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchVideo(ctx, url);
    if (!info) {
      throw new Error("video not found");
    }
    return {
      url: info.url,
      filename: info.filename,
      headers: { Referer: info.referer },
    };
  },
});
