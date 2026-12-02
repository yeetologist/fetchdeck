import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage } from "../../lib/tube.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:www\.)?thisvid\.com(?:\/albums\/(?!most-popular)([a-z0-9-]+)\/|\/playlist\/\d+\/videos?\/[^/?#]+\/?)/i;
const IMG_RE =
  /^https?:\/\/media\.thisvid\.com\/contents\/albums\/main\/(\d+x\d+)\/\d+\/\d+\/\d+\.jpg/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "thisvid-album",
    name: "ThisVid albums",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?thisvid\\.com(?:/albums/[a-z0-9-]+/|/playlist/\\d+/videos?/[^/?#]+/?)",
    ],
  },
  canHandle: (url) => URL_RE.test(url),
  async decryptLinks(ctx, url) {
    if (/\/playlist\/\d+\//i.test(url)) {
      return { links: [{ url: url.replace(/\/playlist\/\d+\/videos?\//i, "/videos/") }] };
    }
    const slug = URL_RE.exec(url)?.[1] ?? "album";
    const page = await fetchPage(ctx, url, "thisvid");
    if (!page) throw new Error("album not found");
    const main = /<div class="photo-holder">\s*<img src="(https?:\/\/[^"]+)"/.exec(page.text)?.[1];
    const big = (main && IMG_RE.exec(main)?.[1]) || "700x525";
    const thumbs = [...page.text.matchAll(/class="tumbpu">\s*<img src="(https?:\/\/[^"]+)"/g)];
    if (thumbs.length === 0) throw new Error("thisvid album has no images");
    const name = decodeHtmlEntities(slug.replace(/-/g, " ")).trim();
    const links = thumbs.map((m, i) => {
      const thumb = m[1] ?? "";
      const res = IMG_RE.exec(thumb)?.[1];
      return { url: res ? thumb.replace(res, big) : thumb, filename: `${name}_${i + 1}.jpg` };
    });
    return { packageName: name, links };
  },
});
