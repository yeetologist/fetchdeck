import { resolveRelativeUrl } from "../../lib/common.ts";
import { fetchPage } from "../../lib/tube.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:(?:[a-z]{2}|www)\.)?spankbang\.(?:com|party)\/([a-z0-9]+)(?:-([a-z0-9]+))?\/playlist\/([^/?#]+)/i;
const URL_PATTERN = URL_RE.source;
const MAX_PAGES = 50;
const video = (id: string) => `https://spankbang.com/${id}/video/`;

export default defineDecrypterPlugin({
  manifest: {
    id: "spankbang-playlist",
    name: "SpankBang playlist",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  async decryptLinks(ctx, url) {
    const [, plid = "", item, slug = ""] = URL_RE.exec(url) ?? [];
    // A playlist entry URL is one video of that playlist.
    if (item) return { packageName: slug, links: [video(item)] };
    let page = await fetchPage(
      ctx,
      `https://spankbang.com/${plid}/playlist/${slug}/`,
      "spankbang",
      {
        cookie: "age_pass=1",
      },
    );
    if (
      !page ||
      />\s*this video is (?:no longer available|private)|video_removed_page/i.test(page.text)
    ) {
      throw new Error("playlist not found");
    }
    const links: string[] = [];
    const itemRe = new RegExp(`"/${plid}-([a-z0-9]+)/playlist/[^"]+"`, "g");
    for (let n = 1; page && n <= MAX_PAGES; n++) {
      const before = links.length;
      for (const m of page.text.matchAll(itemRe)) {
        const v = video(m[1] ?? "");
        if (!links.includes(v)) links.push(v);
      }
      const next = new RegExp(`<a href="(/[^"]+)">${n + 1}</a>`).exec(page.text)?.[1];
      if (links.length === before || !next) break;
      const abs = resolveRelativeUrl(page.finalUrl, next);
      page = abs ? await fetchPage(ctx, abs, "spankbang", { cookie: "age_pass=1" }) : null;
    }
    if (links.length === 0) throw new Error("playlist is empty");
    return { packageName: slug, links };
  },
});
