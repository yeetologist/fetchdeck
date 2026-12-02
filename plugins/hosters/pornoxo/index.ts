import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:\w+\.)?pornoxo\.com\/videos\/(\d+)\/([a-z0-9_-]+)\//i;
const URL_PATTERN = URL_RE.source;

/** HLS master from the player `sources` map, else the first `<source>`/`<video>` src. */
function mediaUrl(text: string): string | undefined {
  const map = /sources\s*[:=]\s*"?\s*(\{[^}]+\})/.exec(text)?.[1];
  if (map) {
    const hls = parseJsonObject<{ hlsAuto?: string }>(map, "pornoxo sources").hlsAuto;
    if (hls?.startsWith("http")) return hls;
  }
  const file = /(['"])file\1:\s*(['"])(http.*?)\2/.exec(text)?.[3];
  if (file) return file.replace(/\\/g, "");
  return /<(?:source|video)[^<>]*? src=['"]([^<>'"]+)['"]/.exec(text)?.[1];
}

async function fetchVideo(ctx: HostContext, url: string) {
  const [, id = "", slug = ""] = URL_RE.exec(url) ?? [];
  const page = await fetchPage(ctx, `https://www.pornoxo.com/videos/${id}/${slug}/`, "pornoxo");
  if (!page || page.text.includes(">Sorry, we couldn't find")) return null;
  const title =
    /<meta property="og:title" content="([^"]*)"/.exec(page.text)?.[1] ??
    /<div id="maincolumn2">\s*?<h1>([^<>]*?)<\/h1>/.exec(page.text)?.[1];
  return { text: page.text, filename: safeName(title, slug, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "pornoxo",
    name: "PornoXO",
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
    const media = mediaUrl(v.text);
    if (!media) throw new Error("pornoxo page has no stream");
    return { url: decodeHtmlEntities(media), filename: v.filename };
  },
});
