import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.|beta\.)?beeg\.com\/(-\d+$|-?\d+\?t=\d+-\d+|-?\d{8,}$)/i;
const API = "https://store.externulls.com";
const CDN = "https://video.beeg.com/";
const QUALITIES = ["2160", "1080", "720", "480", "360", "240"];

type Resources = Readonly<Record<string, string>>;
interface Fact {
  readonly resources?: Resources;
  readonly hls_resources?: Resources;
}
interface FileInfo {
  readonly fc_facts?: readonly Fact[];
  readonly file?: {
    readonly data?: readonly { readonly cd_value?: string }[];
    readonly stuff?: { readonly sf_name?: string };
    readonly resources?: Resources;
    readonly hls_resources?: Resources;
  };
}

/** Best `fl_cdn_<h>` entry as [quality rank, absolute url]. */
function pick(res: Resources | undefined): [number, string] | undefined {
  const i = QUALITIES.findIndex((q) => res?.[`fl_cdn_${q}`]);
  const u = i >= 0 ? res?.[`fl_cdn_${QUALITIES[i]}`] : undefined;
  return u ? [i, u.startsWith("http") ? u : CDN + u] : undefined;
}

async function fetchInfo(ctx: HostContext, url: string) {
  const id = /\/-?0*(\d+)/.exec(url)?.[1] ?? "";
  const t = /[?&]t=(\d+)-(\d+)/.exec(url);
  const extra = t ? `?fc_start=${t[1]}&fc_end=${t[2]}` : "";
  const resp = await ctx.http.fetch(`${API}/facts/file/${id}${extra}`);
  if (resp.status === 404 || resp.text.length < 100) return null;
  const info = parseJsonObject<FileInfo>(resp.text, "beeg");
  const file = info.file ?? {};
  const fact = info.fc_facts?.find((f) => f.resources || f.hls_resources);
  const title = file.stuff?.sf_name || file.data?.[0]?.cd_value;
  const mp4 = pick(
    fact?.resources && Object.keys(fact.resources).length ? fact.resources : file.resources,
  );
  const hls = pick(
    fact?.hls_resources && Object.keys(fact.hls_resources).length
      ? fact.hls_resources
      : file.hls_resources,
  );
  // HLS wins only when it offers a strictly better quality than the progressive file.
  const media = mp4 && (!hls || mp4[0] <= hls[0]) ? mp4[1] : hls?.[1];
  return { id, media, filename: safeName(title, id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "beeg",
    name: "Beeg",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const v = await fetchInfo(ctx, url);
    return v ? { state: "online", filename: v.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const v = await fetchInfo(ctx, url);
    if (!v) throw new Error("video not found");
    let media = v.media;
    if (!media) {
      // No file links: the play_url answer is the path of an HLS master.
      const resp = await ctx.http.fetch(`${API}/video/play_url/${v.id}`);
      const path = resp.status === 200 ? resp.text.trim() : "";
      if (path) media = CDN + path;
    }
    if (!media) throw new Error("beeg: no stream");
    return { url: media, filename: v.filename, headers: { referer: url } };
  },
});
