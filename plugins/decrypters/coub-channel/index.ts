import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

// No lookahead here: the Rust host compiles urlPatterns with `regex`; the view/embed exclusion lives in canHandle.
const URL_PATTERN = "^https?://(?:www\\.)?coub\\.com/[^/?#]+(?:[/?#].*)?$";
const URL_RE = /^https?:\/\/(?:www\.)?coub\.com\/(?!(?:view|embed)\/)[^/?#]+(?:[/?#].*)?$/i;
const PER_PAGE = 100;
// shortcut: at most 50 pages (5000 coubs) per channel; raise if a channel needs more.
const MAX_PAGES = 50;

interface Timeline {
  readonly total_pages?: number;
  readonly coubs?: readonly {
    readonly type?: string;
    readonly permalink?: string;
    readonly title?: string;
    readonly raw_video_title?: string;
    readonly created_at?: string;
  }[];
}

function channelPermalink(url: string): string | null {
  const m = /^https?:\/\/(?:www\.)?coub\.com\/([^/?#]+)/i.exec(url);
  return m ? m[1] : null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "coub-channel",
    name: "Coub Channel",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const lid = channelPermalink(url);
    if (!lid) {
      throw new Error("invalid coub channel url");
    }
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    let pages = 1;
    for (let page = 1; page <= pages && page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(
        `https://coub.com/api/v2/timeline/channel/${lid}?per_page=${PER_PAGE}&permalink=${lid}&order_by=newest&page=${page}`,
      );
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404) {
        throw new Error("coub channel not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`coub channel returned HTTP ${resp.status}`);
      }
      const data = parseJsonObject<Timeline>(resp.text, "coub channel");
      if (page === 1) {
        pages = Math.max(1, data.total_pages ?? 1);
      }
      const coubs = data.coubs ?? [];
      for (const coub of coubs) {
        // Re-coubs are reposts of other channels' items.
        if (coub.type !== "Coub::Simple" || !coub.permalink || !seen.add(coub.permalink)) {
          continue;
        }
        const date = /^\d{4}-\d{2}-\d{2}/.exec(coub.created_at ?? "")?.[0];
        const title = coub.raw_video_title || coub.title || coub.permalink;
        links.push({
          url: `https://coub.com/view/${coub.permalink}`,
          filename: safeName(`${date ? `${date}_` : ""}${title}`, coub.permalink, ".mp4"),
        });
      }
      if (coubs.length === 0) {
        break;
      }
    }
    if (links.length === 0) {
      throw new Error("coub channel has no videos");
    }
    return { packageName: lid, links };
  },
});
