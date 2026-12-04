import { decodeHtmlEntities, extractLinks } from "../../lib/common.ts";
import { base64ToBytes, decodeUtf8 } from "../../lib/mega.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:getcomics\\.org|getcomics\\.info)/(share/uploads/\\d+/\\d+/[a-zA-Z0-9_-]+\\.txt|(?!share/|page/)[^/]+/.+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const TXT_RE = /^https?:\/\/[^/]+\/share\/uploads\/\d+\/\d+\/[a-zA-Z0-9_-]+\.txt$/i;
const SKIP_LINK_RE =
  /(?:imgur\.com|windsplay\.com|\/contact|\/sitemap|\/how-to-download|\.js(?:[?#]|$))/i;
const MAX_REDIRECT_RESOLVES = 15;

export default defineDecrypterPlugin({
  manifest: {
    id: "getcomics",
    name: "GetComics",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?(?:getcomics\\.org|getcomics\\.info)/.+/.+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid getcomics url");
    }
    const targetUrl = url.replace(/^http:\/\//i, "https://");

    if (TXT_RE.test(targetUrl)) {
      const resp = await ctx.http.fetch(targetUrl, {
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("getcomics text list not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`getcomics returned HTTP ${resp.status}`);
      }
      return extractLinks(decodeHtmlEntities(resp.text));
    }

    const resp = await ctx.http.fetch(targetUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("getcomics post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`getcomics returned HTTP ${resp.status}`);
    }

    if (/You have been redirected through this website from a suspicious source/i.test(resp.text)) {
      const b64 = /((?:aHR0c|ZnRwOi)[^?]+)/.exec(targetUrl)?.[1];
      if (!b64) {
        throw new Error("getcomics interstitial target missing");
      }
      return [decodeUtf8(base64ToBytes(b64))];
    }

    const rawTitle = /<title>([^<]+)/i.exec(resp.text)?.[1];
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle)
          .trim()
          .replace(/\s*(?:–|-)?\s*GetComics$/i, "")
          .trim()
      : undefined;

    const rawLinks: string[] = [];
    const postBody = /<section class="post-contents">([\s\S]*?)<strong>(?:Screenshots|Notes)/i.exec(
      resp.text,
    )?.[1];
    if (postBody) {
      rawLinks.push(...extractLinks(postBody));
    } else {
      for (const m of resp.text.matchAll(
        /<h1[^>]+class\s*=\s*["']post-title["'][^>]*>\s*<a[^>]+href\s*=\s*["']([^"']+)["']/gi,
      )) {
        rawLinks.push(m[1]);
      }
      for (const m of resp.text.matchAll(
        /<a[^>]+class\s*=\s*["']page-numbers[^"']*["'][^>]+href\s*=\s*["']([^"']+)["']/gi,
      )) {
        rawLinks.push(m[1]);
      }
      for (const m of resp.text.matchAll(
        /href\s*=\s*["']([^"']+)["'][^>]+class\s*=\s*["']pagination-button/gi,
      )) {
        rawLinks.push(m[1]);
      }
    }

    const links: string[] = [];
    const seen = new Set<string>();
    let resolvedCount = 0;

    for (const raw of rawLinks) {
      let resolved = decodeHtmlEntities(raw).trim();
      if (/run\.php-urls/i.test(resolved) && resolvedCount < MAX_REDIRECT_RESOLVES) {
        resolvedCount += 1;
        const redir = await ctx.http.fetch(resolved, {
          method: "HEAD",
          headers: { Referer: targetUrl },
        });
        if (redir.finalUrl && redir.finalUrl !== resolved) {
          resolved = redir.finalUrl;
        }
      }
      if (!/^https?:\/\//i.test(resolved) || SKIP_LINK_RE.test(resolved) || seen.has(resolved)) {
        continue;
      }
      seen.add(resolved);
      links.push(resolved);
    }

    if (links.length === 0) {
      throw new Error("getcomics post has no links");
    }

    return {
      packageName: packageName && packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
