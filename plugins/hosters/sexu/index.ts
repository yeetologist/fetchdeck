import { decodeHtmlEntities, parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?sexu\.(?:com|site)\/(\d+)\//i;
const URL_PATTERN = URL_RE.source;
const QUALITIES = ["1080p", "720p", "480p", "360p", "320p", "240p"];

interface Clip {
  readonly downloadUrl?: string;
  readonly sources?: ReadonlyArray<{ readonly quality?: string; readonly src?: string }>;
}

function fromSettings(text: string): string | undefined {
  const raw = /var\s*playerSettings\s*=\s*(\{.*?\})\s*;\s*<\/script/s.exec(text)?.[1];
  if (!raw) return undefined;
  let clip: Clip | undefined;
  try {
    clip = (JSON.parse(raw) as { clip?: Clip }).clip;
  } catch {
    return undefined;
  }
  const og = /<meta property="og:video:url" content="([^<>"]+)" \/>/.exec(text)?.[1];
  if (clip?.downloadUrl || og) return clip?.downloadUrl ?? og;
  for (const q of QUALITIES) {
    const hit = clip?.sources?.find((s) => s.quality?.includes(q));
    if (hit?.src) return hit.src;
  }
  return undefined;
}

async function fetchVideo(ctx: HostContext, url: string) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const page = await fetchPage(ctx, url, "sexu");
  if (
    !page ||
    /class\s*=\s*"container page404"|>\s*This video was deleted\s*</.test(page.text) ||
    !URL_RE.test(page.finalUrl)
  ) {
    return null;
  }
  const title = /<title>\s*([^<>"]*?)\s*<\/title>/.exec(page.text)?.[1];
  const filename = safeName(title?.replace(/\.mp4$/i, ""), id, ".mp4");
  return { filename, page, id };
}

async function apiLink(ctx: HostContext, finalUrl: string, id: string): Promise<string> {
  const origin = splitOriginAndPath(finalUrl)?.origin ?? "https://sexu.com";
  const resp = await ctx.http.fetch(`${origin}/api/video-info`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-requested-with": "XMLHttpRequest",
    },
    body: `videoId=${id}`,
  });
  const link = parseJsonObject<{ downloadUrl?: string }>(resp.text, "sexu video-info").downloadUrl;
  if (!link) throw new Error("sexu video-info has no downloadUrl");
  return link;
}

export default defineHosterPlugin({
  manifest: {
    id: "sexu",
    name: "Sexu",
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
    const link = fromSettings(v.page.text) ?? (await apiLink(ctx, v.page.finalUrl, v.id));
    const abs = decodeHtmlEntities(link).replace(/^\/\//, "https://");
    return { url: abs, filename: v.filename };
  },
});
