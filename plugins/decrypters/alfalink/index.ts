import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:peeplink\\.in|alfalink\\.(?:info|to))/([a-f0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const HREF_RE = /href="(https?:\/\/[^"]+)"/gi;
const ARTICLE_RE = /<article\b[\s\S]*?<\/article>/i;

function selfHost(url: string): string | null {
  const match = /^https?:\/\/([^/?#]+)/i.exec(url);
  return match ? match[1].toLowerCase() : null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "alfalink",
    name: "AlfaLink",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const linkId = URL_RE.exec(url)?.[1];
    if (!linkId) {
      throw new Error("invalid alfalink url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
      throw new Error("alfalink entry not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`alfalink returned HTTP ${resp.status}`);
    }
    const pageUrl = resp.finalUrl || url;
    if (!pageUrl.includes(`/${linkId}`)) {
      throw new Error("alfalink entry not found");
    }

    const scope = ARTICLE_RE.exec(resp.text)?.[0] ?? resp.text;
    const host = selfHost(pageUrl);
    const links: string[] = [];
    for (const match of scope.matchAll(HREF_RE)) {
      const raw = decodeHtmlEntities(match[1]).trim();
      if (!/^https?:\/\//i.test(raw)) {
        continue;
      }
      if (host && selfHost(raw) === host) {
        continue;
      }
      if (!links.includes(raw)) {
        links.push(raw);
      }
    }
    if (links.length === 0) {
      throw new Error("alfalink page contained no download links");
    }
    return links;
  },
});
