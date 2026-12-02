import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, safeName, urlExt } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.|m\.)?drtuber\.com\/(?:video|embed)\/(\d+)/i;

async function fetchVideo(ctx: HostContext, url: string) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const pageUrl = /\/embed\//i.test(url)
    ? `https://www.drtuber.com/embed/${id}`
    : `https://www.drtuber.com/video/${id}`;
  const page = await fetchPage(ctx, pageUrl, "drtuber", { cookie: "lang=en" });
  const t = page?.text ?? "";
  if (!page || t.includes("This video was deleted") || page.finalUrl.includes("missing=true"))
    return null;
  if (t.includes("Sorry... Video is private")) return null;
  const title =
    /<title>(.*?) (?:@ |- Free Porn.*?)DrTuber(?:\.com)?<\/title>/.exec(t)?.[1] ??
    /<title>([^<>"]*?) - \d+ - DrTuber\.com<\/title>/.exec(t)?.[1] ??
    /<h1 class="(?:name|title)">(.*?)<\/h1>/.exec(t)?.[1];
  return { id, text: t, title };
}

export default defineHosterPlugin({
  manifest: {
    id: "drtuber",
    name: "DrTuber",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const v = await fetchVideo(ctx, url);
    return v
      ? { state: "online", filename: safeName(v.title, v.id, ".mp4") }
      : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const v = await fetchVideo(ctx, url);
    if (!v) throw new Error("video not found");
    const resp = await ctx.http.fetch(`https://www.drtuber.com/player_config_json/?vid=${v.id}`);
    const files = /files":(.*?\}),/.exec(resp.text)?.[1] ?? "";
    // shortcut: skips the md5-keyed /player_config/ XML route and account downloads; the JSON config and <source> cover current pages.
    const raw =
      /"hq":"(http[^"]+)"/.exec(files)?.[1] ??
      /"lq":"(http[^"]+)"/.exec(files)?.[1] ??
      /<source src="(https?:\/\/[^<>"]*?)" type="video\/mp4"/.exec(v.text)?.[1];
    if (!raw) throw new Error("drtuber page has no stream");
    const media = decodeHtmlEntities(raw.split("\\/").join("/"));
    return { url: media, filename: safeName(v.title, v.id, urlExt(media, ".mp4")) };
  },
});
