import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?hdporn92\\.com/([A-Za-z0-9-]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IGNORE_PATH_RE =
  /^\/(?:actors|categories|contact-us|dmca|feed|tags|wp-content|wp-includes|wp-json)(?:\/|$)/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "hdporn92",
    name: "HDPorn92",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (!URL_RE.test(url)) {
      return false;
    }
    const path = splitOriginAndPath(url)?.path ?? "/";
    return !IGNORE_PATH_RE.test(path);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid hdporn92 url");
    }
    const path = splitOriginAndPath(url)?.path ?? "/";
    if (IGNORE_PATH_RE.test(path)) {
      return [];
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("hdporn92 post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`hdporn92 returned HTTP ${resp.status}`);
    }

    const rawTitle = /<meta[^>]+property\s*=\s*"og:title"[^>]+content\s*=\s*"([^"]*)"/i.exec(
      resp.text,
    )?.[1];
    const packageName = rawTitle ? decodeHtmlEntities(rawTitle).trim() : undefined;

    const links: string[] = [];
    const seen = new Set<string>();
    const addLink = (raw: string) => {
      const clean = decodeHtmlEntities(raw).trim();
      if (/^https?:\/\//i.test(clean) && !seen.has(clean)) {
        seen.add(clean);
        links.push(clean);
      }
    };

    for (const m of resp.text.matchAll(
      /<a\s+class="button"[^>]+href\s*=\s*"([^"]*)"[^>]*>[\s\S]*?Server\s+\d+/gi,
    )) {
      addLink(m[1]);
    }
    for (const m of resp.text.matchAll(/<a[^>]+href\s*=\s*"([^"]*)"[^>]+rel\s*=\s*"noopener"/gi)) {
      if (!/facebook\.com\/sharer|twitter\.com\/intent/i.test(m[1])) {
        addLink(m[1]);
      }
    }
    for (const m of resp.text.matchAll(/<IFRAME\s+SRC="(https?:\/\/[^"]+)"/g)) {
      addLink(m[1]);
    }
    const embedUrl = /<meta[^>]+itemprop\s*=\s*"embedURL"[^>]+content\s*=\s*"([^"]*)"/i.exec(
      resp.text,
    )?.[1];
    if (embedUrl) {
      addLink(embedUrl);
    }

    if (links.length === 0) {
      throw new Error("hdporn92 post has no video links");
    }

    return {
      packageName: packageName && packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
