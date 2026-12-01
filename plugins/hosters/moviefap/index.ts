import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName, urlExt } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:www\.)?moviefap\.com\/(?:videos\/[a-z0-9]+\/([a-z0-9_-]+)\.html|embedding_player\/embedding_feed\.php\?viewkey=([a-z0-9]+))/i;
const QUALITIES = ["1080p", "720p", "360p", "240p"];

async function fetchVideo(ctx: HostContext, url: string) {
  const [, slug, key] = URL_RE.exec(url) ?? [];
  const page = await fetchPage(ctx, url, "moviefap");
  if (!page || page.text.includes("video does not exist")) return null;
  const t = page.text;
  const title =
    /<div id="view_title"><h1>([^<>"]*?)<\/h1>/.exec(t)?.[1] ??
    /id="title" name="title" value="([^<>"]*?)"/.exec(t)?.[1] ??
    slug ??
    key;
  return {
    text: t,
    title,
    isPrivate: t.includes("This video is set to private"),
    embed: Boolean(key),
  };
}

async function findMedia(ctx: HostContext, v: { text: string; embed: boolean }) {
  if (v.embed) return /<file>(https?:\/\/[^<>"]*?)<\/file>/.exec(v.text)?.[1];
  let config =
    /flashvars\.config = escape\("(https?:\/\/[^<>"]*?)"\);/.exec(v.text)?.[1] ??
    /id="config1" name="config1" value="(http[^<>"]+)"/.exec(v.text)?.[1];
  if (!config) return undefined;
  // The query separators are URL-encoded; the secure token is lost unless decoded.
  if (/%[0-9a-f]{2}/i.test(config)) config = decodeURIComponent(config);
  const xml = (await ctx.http.fetch(decodeHtmlEntities(config))).text;
  if (xml.length < 30) return null;
  for (const q of QUALITIES) {
    const u = new RegExp(`<res>${q}</res>\\s*<videoLink>((?:https?:)?//[^<>"]*?)</videoLink>`).exec(
      xml,
    )?.[1];
    if (u) return u;
  }
  return /<videoLink>((?:https?:)?\/\/[^<>"]*?)<\/videoLink>/.exec(xml)?.[1];
}

export default defineHosterPlugin({
  manifest: {
    id: "moviefap",
    name: "MovieFap",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const v = await fetchVideo(ctx, url);
    return v
      ? { state: "online", filename: safeName(v.title, "video", ".mp4") }
      : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const v = await fetchVideo(ctx, url);
    if (!v) throw new Error("video not found");
    if (v.isPrivate) throw new Error("private video (account required)");
    const raw = await findMedia(ctx, v);
    if (raw === null) throw new Error("video not found");
    if (!raw) throw new Error("moviefap page has no stream");
    const media = decodeHtmlEntities(raw.startsWith("//") ? `https:${raw}` : raw);
    return { url: media, filename: safeName(v.title, "video", urlExt(media, ".mp4")) };
  },
});
