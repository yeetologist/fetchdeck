import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

// shortcut: xvideos.red (paid) and account login are left out; add when a premium account flow is needed.
const URL_RE =
  /^https?:\/\/(?:\w+\.)?(?:xvideos[2-5]?\.(?:com|es)|haysex\.biz|xvv1deos\.com)(\/(?:video\.[a-z0-9-]+\/|video\d+\/|embedframe\/[a-z0-9]+|[a-z0-9-]+\/(?:upload|pornstar|model)\/[a-z0-9_-]+\/\d+\/[^/#?]+|prof-video-click\/upload\/[a-z0-9_-]+\/[a-z0-9-]+\/[a-z0-9_-]+).*)/i;
const URL_PATTERN = URL_RE.source;
const BASE = "https://www.xvideos.com";
const OFFLINE_RE =
  />\s*This video has been deleted|Page not found|>\s*Sorry, this video is not available|>We received a request to have this video deleted|class="inlineError"|>\s*Sorry but the page you requested was not found/;

async function fetchVideo(ctx: HostContext, url: string) {
  const path = URL_RE.exec(url)?.[1] ?? "/";
  let page = await fetchPage(ctx, `${BASE}${path}`, "xvideos");
  const real = page && /setVideoURL\('(\/video\.[a-z0-9-]+\/[^']+)'\)/.exec(page.text)?.[1];
  if (page && path.startsWith("/embedframe/") && real) {
    page = await fetchPage(ctx, resolveRelativeUrl(BASE, real) ?? BASE, "xvideos");
  }
  if (!page || OFFLINE_RE.test(page.text)) return null;
  const id = /'html5video',\s*'?(\d+)/.exec(page.text)?.[1] ?? "video";
  const title =
    /"video_title_ori"\s*:\s*"(.*?)"/.exec(page.text)?.[1] ??
    /setVideoTitle\('(.*?)'\)/.exec(page.text)?.[1] ??
    /<title>([^<>"]*?)- XVIDEOS\.COM<\/title>/i.exec(page.text)?.[1];
  const filename = safeName(title ? `${id}_${decodeHtmlEntities(title).trim()}` : id, id, ".mp4");
  return { text: page.text, filename };
}

export default defineHosterPlugin({
  manifest: {
    id: "xvideos",
    name: "XVideos",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const v = await fetchVideo(ctx, url);
    return v ? { state: "online", filename: v.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const v = await fetchVideo(ctx, url);
    if (!v) throw new Error("video not found");
    // HLS master first (up to 1080p); progressive URLs are usually SD only.
    const media =
      /setVideoHLS\('(.*?)'\)/.exec(v.text)?.[1] ||
      /html5player\.setVideoUrlHigh\('(.*?)'\)/i.exec(v.text)?.[1] ||
      /html5player\.setVideoUrlLow\('(.*?)'\)/i.exec(v.text)?.[1];
    if (!media) throw new Error("xvideos page has no stream");
    return { url: decodeHtmlEntities(media), filename: v.filename };
  },
});
