import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { fetchPage, safeName, urlExt } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?youjizz\.com\/videos\/(?:embed\/\d+|.*?-\d+\.html)/i;
const URL_PATTERN = URL_RE.source;

interface Encoding {
  readonly quality?: unknown;
  readonly filename?: unknown;
}

function normalize(url: string): string {
  const embed = /\/embed\/(\d+)/.exec(url)?.[1];
  return embed ? `https://www.youjizz.com/videos/x-${embed}.html` : url;
}

/** Best numeric progressive quality; the HLS entry only when nothing else exists. */
function pickEncoding(list: readonly Encoding[]): string | undefined {
  let best: string | undefined;
  let bestQ = -1;
  let hls: string | undefined;
  for (const e of list) {
    if (typeof e.filename !== "string") continue;
    if (e.filename.includes(".m3u8")) {
      hls ??= e.filename;
      continue;
    }
    const q = typeof e.quality === "string" ? Number.parseInt(e.quality, 10) : Number.NaN;
    if (typeof e.quality === "string" && Number.isNaN(q)) continue;
    const rank = Number.isNaN(q) ? 0 : q;
    if (rank > bestQ) {
      bestQ = rank;
      best = e.filename;
    }
  }
  return best ?? hls;
}

async function fetchVideo(ctx: HostContext, url: string) {
  const page = await fetchPage(ctx, normalize(url), "youjizz");
  if (!page) return null;
  const title =
    /<h2>(.*?)<\/h2>/.exec(page.text)?.[1]?.trim() ||
    /<title>(.*?)<\/title>/.exec(page.text)?.[1]?.trim() ||
    /title1">(.*?)</.exec(page.text)?.[1];
  const embed = /src=(['"]|&#x22;)(https?:\/\/(?:www\.)?youjizz\.com\/videos\/embed\/\d+)\1/.exec(
    page.text,
  )?.[2];
  // The player data now sits on the watch page; older pages only carry it in the embed frame.
  let player: { text: string; finalUrl: string } | null = page;
  if (!page.text.includes("dataEncodings")) {
    if (!embed) return null;
    player = await fetchPage(ctx, decodeHtmlEntities(embed), "youjizz");
    if (!player) return null;
  }
  const raw = /dataEncodings\s*=\s*(\[.*?\]);/s.exec(player.text)?.[1];
  let media: string | undefined;
  if (raw) {
    try {
      media = pickEncoding(JSON.parse(raw) as Encoding[]);
    } catch {
      media = undefined;
    }
  }
  media ??= /<source src="([^"]+)/.exec(player.text)?.[1];
  const abs = media ? resolveRelativeUrl(player.finalUrl, decodeHtmlEntities(media)) : null;
  return {
    media: abs ?? undefined,
    filename: safeName(title, "video", abs ? urlExt(abs, ".mp4") : ".mp4"),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "youjizz",
    name: "YouJizz",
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
    if (!v.media) throw new Error("youjizz player has no stream");
    return { url: v.media, filename: v.filename };
  },
});
