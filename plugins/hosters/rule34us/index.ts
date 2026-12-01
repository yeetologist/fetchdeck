import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage, urlExt } from "../../lib/tube.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?rule34\.us\/index\.php\?r=posts\/view&id=(\d+)/i;
const URL_PATTERN = URL_RE.source;
const HEADERS = { cookie: "fringeBenefits=yup" };

async function fetchPost(ctx: HostContext, url: string) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const page = await fetchPage(ctx, url, "rule34.us", HEADERS);
  if (!page?.finalUrl.includes(id)) {
    return null;
  }
  const raw =
    /<a href="(https?:\/\/[^"]+)"><li class="character-tag"/.exec(page.text)?.[1] ??
    /(https?:\/\/img\d+\.[^/]+\/images\/[^"']+)/.exec(page.text)?.[1];
  const media = raw ? decodeHtmlEntities(raw) : undefined;
  return { media, filename: `${id}${media ? urlExt(media, ".png") : ".png"}` };
}

export default defineHosterPlugin({
  manifest: {
    id: "rule34us",
    name: "Rule34.us",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async checkOnline(ctx, url) {
    const post = await fetchPost(ctx, url);
    return post ? { state: "online", filename: post.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url) {
    const post = await fetchPost(ctx, url);
    if (!post) {
      throw new Error("post not found");
    }
    if (!post.media) {
      throw new Error("rule34.us post has no media URL");
    }
    return { url: post.media, filename: post.filename };
  },
});
