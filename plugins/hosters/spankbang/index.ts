import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:(?:[a-z]{2}|www)\.)?spankbang\.(?:com|party)\/([a-z0-9]+)\/(?:video|embed)\b/i;
const URL_PATTERN = URL_RE.source;
const OFFLINE_RE =
  />\s*this video is (?:no longer available|private|under review)|>\s*este vídeo já não está disponível|video_removed_page/i;
const QUALITIES = ["4k", "1080p", "720p", "480p", "320p", "240p"];

/** Best progressive stream from `stream_data`, else its HLS master. */
function pickStream(text: string): string | undefined {
  const js = /var stream_data = (\{.*?\})/s.exec(text)?.[1];
  if (!js) return undefined;
  const data = JSON.parse(js.replace(/'/g, '"')) as Record<string, unknown>;
  for (const q of [...QUALITIES, "m3u8"]) {
    const v = data[q];
    const first = Array.isArray(v) ? v[0] : v;
    if (typeof first === "string" && first) return first;
  }
  return undefined;
}

async function fetchVideo(ctx: HostContext, url: string) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const page = await fetchPage(ctx, `https://spankbang.com/${id}/video/`, "spankbang", {
    cookie: "age_pass=1; sb_session=1",
  });
  if (!page || OFFLINE_RE.test(page.text)) return null;
  const title =
    /"name"\s*:\s*"(.*?)"/.exec(page.text)?.[1] ??
    /<meta\s*name\s*=\s*"twitter:description"\s*content\s*=\s*"(?:\s*Watch\s*)?([^<>"]+)\s+on SpankBang now/.exec(
      page.text,
    )?.[1] ??
    /<h1\s*title\s*=\s*"(.*?)"/.exec(page.text)?.[1];
  return { text: page.text, filename: safeName(title, id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "spankbang",
    name: "SpankBang",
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
  // shortcut: no account login and no `/api/videos/stream` fallback; add when stream_data disappears.
  async resolveDownload(ctx, url) {
    const v = await fetchVideo(ctx, url);
    if (!v) throw new Error("video not found");
    const media = pickStream(v.text);
    if (!media) throw new Error("spankbang page has no stream");
    return { url: decodeHtmlEntities(media), filename: v.filename };
  },
});
