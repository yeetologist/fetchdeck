import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?nonktube\.com\/video\/([a-z0-9-]+)/i;

/** Best entry of a player `sources: [...]` array (file/src + label/res); skips DASH. */
export function pickSource(text: string): string | undefined {
  const list =
    /"?sources"?\s*:\s*(\[[^\]]+\])/.exec(text)?.[1] ??
    /[A-Za-z0-9]+\s*:\s*(\[[^\]]+[a-z0-9]{60}\/v\.mp4[^\]]+\])/.exec(text)?.[1];
  if (!list) return undefined;
  let best: string | undefined;
  let bestQ = -1;
  for (const entry of list.match(/\{[^}]*\}|"https?:[^"]+"/g) ?? []) {
    const url =
      /^"(https?:[^"]+)"$/.exec(entry)?.[1] ??
      /["']?(?:file|src)["']?\s*:\s*["']([^"']+)["']/.exec(entry)?.[1];
    if (!url || url.includes(".mpd")) continue;
    const q = Number(/["']?(?:label|res)["']?\s*:\s*["']?(\d+)p?["']?/.exec(entry)?.[1] ?? 0);
    if (q > bestQ) {
      bestQ = q;
      best = url;
    }
  }
  return best ? decodeHtmlEntities(best.split("\\/").join("/")) : undefined;
}

async function fetchVideo(ctx: HostContext, url: string) {
  const slug = URL_RE.exec(url)?.[1] ?? "";
  const page = await fetchPage(ctx, url.replace(/^http:/i, "https:"), "nonktube");
  if (!page || page.text.includes('class="error-404 not-found') || !URL_RE.test(page.finalUrl)) {
    return null;
  }
  return { text: page.text, filename: safeName(slug.replace(/-/g, " "), slug, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "nonktube",
    name: "Nonktube",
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
    const media = pickSource(v.text);
    if (!media) throw new Error("nonktube page has no stream");
    return { url: media, filename: v.filename };
  },
});
