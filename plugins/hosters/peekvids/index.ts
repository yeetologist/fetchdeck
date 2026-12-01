import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";
import { pickMedia } from "../pornflip/index.ts";

// Same player as playvids/pornflip: data-src<q> attributes, else an HLS master <source>.
const URL_RE =
  /^https?:\/\/(?:www\.)?peekvids\.com\/(?:watch\?v=|v\/)([A-Za-z0-9_-]+)(?:\/([A-Za-z0-9_-]+))?/i;
const OFFLINE_RE = /Video not found<|class="play-error"|This video was (?:deleted|removed)/;

async function fetchVideo(ctx: HostContext, url: string) {
  const [, a = "", b] = URL_RE.exec(url) ?? [];
  const page = await fetchPage(ctx, url.replace(/^http:/i, "https:"), "peekvids");
  if (!page || OFFLINE_RE.test(page.text)) return null;
  const title = /<title>\s*([^<>]+?)(?: - PeekVids)?\s*<\/title>/.exec(page.text)?.[1];
  return { text: page.text, filename: safeName(title, b ?? a, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "peekvids",
    name: "PeekVids",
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
    // shortcut: no 429 captcha form or account login; yt-dlp is tried first anyway.
    const media = pickMedia(v.text.replace(/data-hls-src/g, "data-src"));
    if (!media) throw new Error("peekvids page has no stream");
    return { url: media, filename: v.filename };
  },
});
