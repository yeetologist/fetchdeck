import { bestMedia, fetchMediaList, mediaDefinition } from "../../lib/aylo.ts";
import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:[a-z]{2}\.|www\.)?(youporn\.com|youpornru\.com|youporngay\.com|yourporn\.sexy)\/(?:watch|embed)\/(\d+)(?:\/([a-z0-9-]+)\/?)?/i;
const OFFLINE_RE =
  /<div id="video-not-found-related"|watchRemoved"|class='video-not-found'|404 - Page Not Found<|id="title_404"|>\s*This video has been removed|class="video-not-found-header"|class\s*=\s*["']geo-blocked-content["']>\s*This video has been disabled/i;

async function fetchVideo(ctx: HostContext, url: string) {
  const [, host = "", id = "", slug] = URL_RE.exec(url) ?? [];
  const page = await fetchPage(ctx, `https://www.${host.toLowerCase()}/watch/${id}/`, host, {
    cookie: "age_verified=1; yp-device=1; language=en",
  });
  if (
    !page ||
    /\/video-(?:removed|inactive|disabled)/i.test(page.finalUrl) ||
    OFFLINE_RE.test(page.text)
  ) {
    return null;
  }
  const t = page.text;
  if (/class\s*=\s*["']geo-blocked-content["']>/i.test(t)) throw new Error("GEO-blocked");
  const reason = /<div class="video-disabled-wrapper">\s*<h1>([^<>"]+)<\/h1>/.exec(t)?.[1];
  if (reason) throw new Error(reason);
  const raw =
    /property="og:title" content="([^"]+)"/.exec(t)?.[1] ??
    /<title>(.*?)<\/title>/.exec(t)?.[1] ??
    slug?.replace(/-/g, " ");
  const title = raw
    ? decodeHtmlEntities(raw)
        .replace(/ - Free Porn Videos.*$/i, "")
        .replace(/ Video - Youporn\.com$/i, "")
    : undefined;
  return { text: t, filename: safeName(title, id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "youporn",
    name: "YouPorn",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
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
    if (v.text.includes('for="privateLogin_password"')) throw new Error("password-protected video");
    const defs = mediaDefinition(v.text);
    const api = defs.find((d) => d.format === "mp4")?.videoUrl;
    const pick = bestMedia(api ? await fetchMediaList(ctx, api) : defs, "hls");
    const media =
      pick?.videoUrl ??
      /meta name="twitter:player:stream" content="(http[^<>"']+)"/.exec(v.text)?.[1];
    if (!media) throw new Error("youporn page has no stream");
    return { url: media.replace(/&amp;/g, "&"), filename: v.filename };
  },
});
