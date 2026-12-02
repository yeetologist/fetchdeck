import { parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?manyvids\.com\/Video\/(\d+)/i;
const URL_PATTERN = URL_RE.source;
const API = "https://video-player-bff.estore.kiwi.manyvids.com/vercel/videos";

interface Public {
  readonly statusCode?: number;
  readonly data?: {
    readonly title?: string;
    readonly size?: string;
    readonly price?: { readonly free?: boolean };
    readonly model?: { readonly displayName?: string };
  };
}
interface Private {
  readonly data?: {
    readonly filepath?: string;
    readonly transcodedFilepath?: string;
    readonly teaser?: { readonly filepath?: string };
  };
}

async function fetchInfo(ctx: HostContext, url: string) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const resp = await ctx.http.fetch(`${API}/${id}`);
  const info = parseJsonObject<Public>(resp.text, "manyvids video");
  if (info.statusCode !== 200 || !info.data) return null;
  const base = `${info.data.model?.displayName ?? "manyvids"}_${info.data.title ?? id}`;
  return { id, data: info.data, base, size: parseHumanSize(info.data.size) };
}

export default defineHosterPlugin({
  manifest: {
    id: "manyvids",
    name: "ManyVids",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const v = await fetchInfo(ctx, url);
    return v
      ? { state: "online", filename: safeName(v.base, v.id, ".mp4"), sizeBytes: v.size }
      : { state: "offline" };
  },
  // shortcut: no account (the site only allows cookie login behind reCAPTCHA); purchased videos need it.
  async resolveDownload(ctx, url) {
    const v = await fetchInfo(ctx, url);
    if (!v) throw new Error("video not found");
    const resp = await ctx.http.fetch(`${API}/${v.id}/private`);
    const p = parseJsonObject<Private>(resp.text, "manyvids private").data ?? {};
    // Free videos expose an unsigned original (403), so the transcoded copy wins there.
    const full =
      v.data.price?.free && p.transcodedFilepath
        ? p.transcodedFilepath
        : (p.filepath ?? p.transcodedFilepath);
    if (full) return { url: full, filename: safeName(v.base, v.id, ".mp4") };
    if (p.teaser?.filepath)
      return { url: p.teaser.filepath, filename: safeName(`${v.base}_PREVIEW`, v.id, ".mp4") };
    throw new Error("purchase required");
  },
});
