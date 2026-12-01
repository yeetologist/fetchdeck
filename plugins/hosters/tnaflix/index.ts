import { parseJsonObject } from "../../lib/common.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

// tnaflix.com and empflix.com share one player and the /ajax/video-player API.
const URL_RE =
  /^https?:\/\/(?:[a-z0-9]+\.)?(tnaflix|empflix)\.com\/(?:view_video\.php\?viewkey=[a-z0-9]+|video\/\d+|embedding_player\/embedding_feed\.php\?viewkey=[a-z0-9]+|.*?video\d+)/i;
const OFFLINE_RE = /class="errorPage page404"|> This video is set to private/;
const COOKIE =
  "content_filter2=type%3Dstraight%26filter%3Dcams; content_filter3=type%3Dstraight%2Ctranny%2Cgay%26filter%3Dcams";

/** Highest `<height>`-tagged mp4 in `list` (pairs of url + height). */
function best(list: [string, number][]): string | undefined {
  return list.sort((a, b) => b[1] - a[1])[0]?.[0];
}

async function fetchVideo(ctx: HostContext, url: string) {
  const site = (URL_RE.exec(url)?.[1] ?? "tnaflix").toLowerCase();
  const pageUrl = url
    .replace(/^http:/i, "https:")
    .replace("embedding_player/embedding_feed", "view_video");
  const page = await fetchPage(ctx, pageUrl, site, { cookie: COOKIE });
  if (!page || OFFLINE_RE.test(page.text) || page.finalUrl.includes("errormsg=true")) return null;
  const t = page.text;
  const id =
    /video(\d+)$/.exec(url)?.[1] ??
    /player\.[^/]+\/video\/(\d+)/.exec(url)?.[1] ??
    /video(\d+)$/.exec(page.finalUrl)?.[1] ??
    /id="VID" type="hidden" value="(\d+)"/.exec(t)?.[1];
  const title =
    /<title>([^<>]*?) - TNAFlix Porn Videos<\/title>/.exec(t)?.[1] ??
    /<meta property="og:title" content="([^<>]*?)"/.exec(t)?.[1] ??
    /\/([^/]+)\/video\d+$/.exec(url)?.[1]?.replace(/-/g, " ");
  return { site, id, text: t, filename: safeName(title, id ?? "video", ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "tnaflix",
    name: "TNAFlix / EMPFlix",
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
    // shortcut: skips the login-only "Download in N" links, which mostly 403 for guests.
    const inPage = [
      ...v.text.matchAll(
        /<source src="(https?:\/\/[^"]+)"[^>]*type="video\/mp4"[^>]*size="(\d+)"/g,
      ),
    ].map((m): [string, number] => [m[1] ?? "", Number(m[2])]);
    let media = best(inPage);
    if (!media) {
      if (!v.id) throw new Error(`${v.site}: no video id`);
      const resp = await ctx.http.fetch(`https://www.${v.site}.com/ajax/video-player/${v.id}`);
      const html = parseJsonObject<{ html?: string }>(resp.text, v.site).html ?? "";
      media = best(
        [...html.matchAll(/src="(https?:\/\/[^"]+)"/g)]
          .map((m): [string, number] => [
            m[1] ?? "",
            Number(/(\d{2,})p/.exec(m[1] ?? "")?.[1] ?? -1),
          ])
          .filter((p) => p[1] > 0),
      );
    }
    if (!media) throw new Error(`${v.site} page has no stream`);
    return { url: media, filename: v.filename };
  },
});
