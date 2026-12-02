import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:www\.|[a-z]{2}\.)?(?:redtube\.(?:cn\.com|com|tv|com\.br)\/|embed\.redtube\.(?:cn\.com|com|tv|com\.br)\/[^<>"]*?\?id=)(\d{4,})/i;
const URL_PATTERN = URL_RE.source;
const OFFLINE_RE =
  /is no longer available|>\s*404 Not Found<|class="video-deleted-info"|class="unavailable_text"|>\s*This video has been removed|>\s*Video has been flagged for verification|>Error Page Not Found|<title>Kostenlose Porno Sexvideos/;

interface Media {
  readonly videoUrl?: string;
  readonly format?: string;
  readonly quality?: unknown;
  readonly videoSize?: number;
}

function best(list: readonly Media[]): Media | undefined {
  let pick: Media | undefined;
  let max = 0;
  for (const m of list) {
    const q = typeof m.quality === "string" ? Number.parseInt(m.quality, 10) : Number.NaN;
    if (m.videoUrl && q > max) {
      max = q;
      pick = m;
    }
  }
  return pick;
}

async function pickMedia(ctx: HostContext, text: string, base: string) {
  const vars = /playervars: (.+?\}),\n/.exec(text)?.[1];
  if (!vars) {
    const src = /source src="(http.*?)(?:"|%3D%22)/.exec(text)?.[1];
    return src ? { url: decodeHtmlEntities(src) } : undefined;
  }
  const defs = (JSON.parse(vars) as { mediaDefinitions?: Media[] }).mediaDefinitions ?? [];
  const mp4 = defs.find((d) => d.format === "mp4" && d.videoUrl);
  if (mp4?.videoUrl) {
    const api = resolveRelativeUrl(base, mp4.videoUrl) ?? mp4.videoUrl;
    const resp = await ctx.http.fetch(api);
    const pick = best(JSON.parse(resp.text) as Media[]);
    if (pick?.videoUrl) return { url: pick.videoUrl, size: pick.videoSize };
  }
  const hls = best(defs) ?? defs.find((d) => d.format === "hls" && d.videoUrl);
  return hls?.videoUrl
    ? { url: resolveRelativeUrl(base, hls.videoUrl) ?? hls.videoUrl }
    : undefined;
}

async function fetchVideo(ctx: HostContext, url: string) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const page = await fetchPage(ctx, `https://www.redtube.com/${id}`, "redtube", {
    cookie: "language=en",
  });
  if (!page || OFFLINE_RE.test(page.text)) return null;
  const title = /property="og:title" content="([^<>"]+)"/.exec(page.text)?.[1];
  return { page, filename: safeName(title, id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "redtube",
    name: "RedTube",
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
    if (v.page.text.includes('class="private_video_text"')) {
      throw new Error("private video (account required)");
    }
    const media = await pickMedia(ctx, v.page.text, v.page.finalUrl);
    if (!media) throw new Error("redtube page has no stream");
    return { url: media.url, filename: v.filename };
  },
});
