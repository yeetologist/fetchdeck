import { base64ToBytes } from "../../lib/mega.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.|m\.)?(fux|4tube)\.com\/(?:videos?|embed)\/(\d+)\/?([\w-]+)?/i;
const QUALITIES = ["1080", "720", "480", "360", "240"];

function decodeState(b64: string): string {
  const raw = String.fromCharCode(...base64ToBytes(b64));
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

async function fetchVideo(ctx: HostContext, url: string) {
  const [, site = "", id = "", slug] = URL_RE.exec(url) ?? [];
  const host = `${site.toLowerCase()}.com`;
  const page = await fetchPage(ctx, `https://www.${host}/videos/${id}/${slug ?? "video"}`, site, {
    "accept-language": "en-AU,en;q=0.8",
  });
  if (!page || /\/videos?\?error=\d+/.test(page.finalUrl) || !URL_RE.test(page.finalUrl)) {
    return null;
  }
  const t = page.text;
  const title =
    /property\s*=\s*"og:title"\s*content\s*=\s*"(.*?)\s*(?:\|\s+.*?)?"/.exec(t)?.[1] ??
    /\/videos?\/\d+\/([\w-]+)/.exec(t)?.[1] ??
    slug;
  const b64 = /window\.INITIALSTATE = '([^"']+)'/.exec(t)?.[1];
  const source = b64 ? decodeState(b64) : t;
  const mediaId =
    /"mediaId":(\d{2,})/.exec(source)?.[1] ??
    /embedPlayer\((\d+), \d+, \[/.exec(t)?.[1] ??
    /id="download\d+p" data-id="(\d+)"/.exec(t)?.[1];
  const quals = /\((\d+)\s*,\s*\d+\s*,\s*\[([0-9,]+)\]\);/.exec(t)?.[2]?.replace(/,/g, "+");
  return {
    host,
    mediaId,
    quals: quals ?? QUALITIES.join("+"),
    gone: t.includes("This video is no longer available"),
    filename: safeName(title, id, ".mp4"),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "fux",
    name: "Fux / 4tube",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const v = await fetchVideo(ctx, url);
    return v && !(v.gone && !v.mediaId)
      ? { state: "online", filename: v.filename }
      : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const v = await fetchVideo(ctx, url);
    if (!v) throw new Error("video not found");
    if (!v.mediaId) throw new Error(v.gone ? "video not found" : "fux: no media id");
    const resp = await ctx.http.fetch(`https://token.${v.host}/${v.mediaId}/desktop/${v.quals}`, {
      method: "POST",
      headers: { accept: "application/json, text/javascript, */*; q=0.01" },
      body: "",
    });
    // shortcut: takes the best "success" token without a HEAD probe, add probing if dead tokens appear.
    const media =
      QUALITIES.map(
        (q) =>
          new RegExp(`"${q}":{"status":"success","token":"(http[^<>"]*?)"`).exec(resp.text)?.[1],
      ).find(Boolean) ?? /"token":"(https?:\/\/[^<>"]*?)"/.exec(resp.text)?.[1];
    if (!media) throw new Error(v.gone ? "video not found" : "fux: no stream token");
    return { url: media.split("\\/").join("/"), filename: v.filename };
  },
});
