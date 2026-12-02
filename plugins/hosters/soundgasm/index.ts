import { fetchPage, safeName, urlExt } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?soundgasm\.net\/u\/[^/]+\/[^/?#]+/i;
const URL_PATTERN = URL_RE.source;

async function fetchAudio(ctx: HostContext, url: string) {
  const page = await fetchPage(ctx, url, "soundgasm");
  if (!page || page.text.includes("Page Not Found")) {
    return null;
  }
  const title = /"title"\s*>\s*(.*?)\s*</.exec(page.text)?.[1];
  if (!title) {
    return null;
  }
  const user = /soundgasm\.net\/u\/.*?"\s*>\s*(.*?)\s*</.exec(page.text)?.[1] ?? "unknown";
  const media = /(https?:\/\/media\.soundgasm\.net\/sounds\/[a-f0-9]+\.(?:ogg|m4a|mp3))/.exec(
    page.text,
  )?.[1];
  const name = `${title} by ${user}`;
  return { media, filename: safeName(name, "audio", media ? urlExt(media, ".m4a") : "") };
}

export default defineHosterPlugin({
  manifest: {
    id: "soundgasm",
    name: "Soundgasm",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const audio = await fetchAudio(ctx, url);
    return audio ? { state: "online", filename: audio.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const audio = await fetchAudio(ctx, url);
    if (!audio) {
      throw new Error("audio not found");
    }
    if (!audio.media) {
      throw new Error("soundgasm page has no media URL");
    }
    return { url: audio.media, filename: audio.filename };
  },
});
