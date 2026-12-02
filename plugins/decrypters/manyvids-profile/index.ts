import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?manyvids\.com\/Profile\/(\d+)(?:\/([^/?#]+))?/i;
const URL_PATTERN = URL_RE.source;
const MAX_PAGES = 100;

interface StorePage {
  readonly data?: readonly {
    readonly id?: string;
    readonly title?: string;
    readonly slug?: string;
    readonly creator?: { readonly slug?: string };
  }[];
  readonly pagination?: { readonly total?: number; readonly nextPage?: number };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "manyvids-profile",
    name: "ManyVids profile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  // shortcut: store videos only (no thumbnails, no purchased-history crawl without an account).
  async decryptLinks(ctx, url) {
    const [, id = "", slug] = URL_RE.exec(url) ?? [];
    const links: { url: string; filename: string }[] = [];
    const seen = new Set<string>();
    let creator = slug;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(
        `https://www.manyvids.com/bff/store/videos/${id}/?page=${page}`,
      );
      if (resp.status === 404) throw new Error("profile not found");
      const body = parseJsonObject<StorePage>(resp.text, "manyvids store");
      if (!body.pagination?.total) throw new Error("profile has no videos");
      for (const v of body.data ?? []) {
        if (!v.id || seen.has(v.id)) continue;
        seen.add(v.id);
        creator = v.creator?.slug ?? creator;
        links.push({
          url: `https://www.manyvids.com/Video/${v.id}/${v.slug ?? ""}`,
          filename: safeName(`${v.creator?.slug ?? id}_${v.title ?? v.id}`, v.id, ".mp4"),
        });
      }
      if (!body.pagination.nextPage) break;
    }
    return { packageName: creator ?? id, links };
  },
});
