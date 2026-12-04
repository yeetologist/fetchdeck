import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS = "(?:gelbooru\\.com|safebooru\\.org|tbib\\.org|booru\\.org|xbooru\\.com)";
const URL_PATTERN = `^https?://(?:[a-z0-9\\-]+\\.)?${HOSTS}/index\\.php\\?page=post&s=list&tags=([A-Za-z0-9_\\-%+]+)(?:&.*)?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 20;
const PAGE_SIZE = 20;

function extractPostIds(html: string): string[] {
  const ids: string[] = [];
  const re1 = /id="(?:s|p)(\d+)"/gi;
  let m = re1.exec(html);
  while (m !== null) {
    ids.push(m[1]);
    m = re1.exec(html);
  }
  if (ids.length > 0) {
    return ids;
  }
  const re2 = /page=post&[^"]*id=(\d+)&tags=/gi;
  m = re2.exec(html);
  while (m !== null) {
    ids.push(m[1]);
    m = re2.exec(html);
  }
  return ids;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gelbooru-list",
    name: "Gelbooru Tag List",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid gelbooru list url");
    }
    const tags = decodeHtmlEntities(decodeURIComponent(match[1])).trim();
    const baseUrl = url.replace(/&pid=\d+/gi, "");
    const origin = splitOriginAndPath(url)?.origin ?? "https://gelbooru.com";

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];
    let offset = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      const pageUrl = page === 0 ? baseUrl : `${baseUrl}&pid=${offset}`;
      const resp = await ctx.http.fetch(pageUrl, {
        headers: { Cookie: "fringeBenefits=yup" },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (
        resp.status === 404 ||
        resp.status === 410 ||
        />\s*Nobody here but us chickens|Check your blacklist/i.test(resp.text)
      ) {
        if (page === 0) {
          throw new Error("gelbooru tag list not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`gelbooru returned HTTP ${resp.status}`);
      }

      const ids = extractPostIds(resp.text);
      if (ids.length === 0) {
        break;
      }
      let added = 0;
      for (const id of ids) {
        if (seen.has(id)) {
          continue;
        }
        seen.add(id);
        links.push({
          url: `${origin}/index.php?page=post&s=view&id=${id}`,
        });
        added += 1;
        offset += 1;
      }
      if (
        added === 0 ||
        ids.length < PAGE_SIZE ||
        />Unable to go this deep in pagination/i.test(resp.text)
      ) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("no posts found in gelbooru tag list");
    }

    return {
      packageName: tags,
      links,
    };
  },
});
