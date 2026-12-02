import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:\w+\.)?(?:xvideos[2-5]?\.(?:com|es)|haysex\.biz|xvv1deos\.com)\/(?:profiles|(?:pornstar-|amateur-|model-)?(?:channels|models|pornstars))\/([A-Za-z0-9_-]+)/i;
const URL_PATTERN = URL_RE.source;
const BASE = "https://www.xvideos.com";
const MAX_PAGES = 100;

interface Listing {
  readonly nb_videos?: number;
  readonly videos?: readonly {
    readonly id?: number;
    readonly eid?: string;
    readonly u?: string;
    readonly tf?: string;
  }[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "xvideos-profile",
    name: "XVideos profile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  // shortcut: uploaded videos only; quickies/shorts, favourites and photo galleries are not crawled.
  async decryptLinks(ctx, url) {
    const user = URL_RE.exec(url)?.[1] ?? "";
    const api = `${BASE}/channels/${user}/videos/new`;
    const links: { url: string; filename: string }[] = [];
    const seen = new Set<string>();
    for (let page = 0; page < MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(page === 0 ? api : `${api}/${page}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: page === 0 ? "is_first=true&main_cats=false" : "main_cats=false",
      });
      if (resp.status === 400 || resp.status === 403 || resp.status === 404) {
        if (links.length === 0) throw new Error("profile not found");
        break;
      }
      const data = parseJsonObject<Listing>(resp.text, "xvideos profile");
      if (!data.nb_videos) {
        if (links.length === 0) throw new Error("profile has no videos");
        break;
      }
      let added = 0;
      for (const v of data.videos ?? []) {
        const slug = v.u?.split("/").pop();
        if (!v.eid || !slug || seen.has(v.eid)) continue;
        seen.add(v.eid);
        added++;
        const name = v.tf ? `${v.id}_${v.tf}` : `${v.id ?? v.eid}`;
        links.push({
          url: `${BASE}/video.${v.eid}/${slug}`,
          filename: safeName(name, String(v.eid), ".mp4"),
        });
      }
      if (added === 0 || links.length >= data.nb_videos) break;
    }
    return { packageName: user, links };
  },
});
