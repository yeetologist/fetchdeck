import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

// Comic pages expose outgoing links in `newcomic-m-buttons` / `newcomic-mask-bottom`
// blocks; list pages additionally carry `Previous`/`Next`/page-number links to more
// `newcomic.info` pages, which the crawler picks up again.
const URL_PATTERN = "^https?://(?:\\w+\\.)?newcomic\\.info/(?:tags/)?([\\w\\-.%/]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BUTTONS_BLOCK_RE =
  /<div[^>]+class\s*=\s*"newcomic-m-buttons"[^>]*>([\s\S]*?)<div[^>]+class\s*=\s*"newcomic-section newcomic-related"/i;
const MASK_LINK_RE =
  /<div[^>]*class\s*=\s*"[^"]*newcomic-mask-bottom[^"]*"[^>]*>\s*<a[^>]*href\s*=\s*"\s*([^"\s]*)/gi;
const PAGER_RE = /<a[^>]+href\s*=\s*"([^"]+\/tags\/[^"]+)"[^>]*>(?:Previous|Next|\d+)<\/a>/gi;
const ANCHOR_RE = /<a[^>]+href\s*=\s*"([^"]+)"/gi;
const TITLE_RE =
  /(?:og:)?(?:title|description)"[^>]*content=["'](?:\s*Watch\s+Couchtuner\s*)?([^"']+?)\s+(?:online\s+for\s+free|\|)/i;

function normalise(raw: string, baseUrl: string): string | undefined {
  const decoded = decodeHtmlEntities(raw).trim();
  if (!decoded) {
    return undefined;
  }
  const withScheme = decoded.replace(/^\/\//, "https://");
  if (/^https?:\/\//i.test(withScheme)) {
    return withScheme;
  }
  return resolveRelativeUrl(baseUrl, withScheme) ?? undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "newcomic",
    name: "NewComic",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("comic page not found on newcomic");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`newcomic returned HTTP ${resp.status}`);
    }
    const pageUrl = resp.finalUrl || url;
    const raws: string[] = [];

    const buttonsBlock = BUTTONS_BLOCK_RE.exec(resp.text)?.[1];
    if (buttonsBlock) {
      for (const match of buttonsBlock.matchAll(ANCHOR_RE)) {
        raws.push(match[1]);
      }
    }
    if (raws.length === 0) {
      for (const match of resp.text.matchAll(MASK_LINK_RE)) {
        raws.push(match[1]);
      }
      for (const match of resp.text.matchAll(PAGER_RE)) {
        raws.push(match[1]);
      }
    }

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const raw of raws) {
      const link = normalise(raw, pageUrl);
      if (!link || seen.has(link)) {
        continue;
      }
      seen.add(link);
      links.push({ url: link });
    }
    if (links.length === 0) {
      throw new Error("newcomic page contained no download links");
    }
    const title = TITLE_RE.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() || undefined : undefined,
      links,
    };
  },
});
