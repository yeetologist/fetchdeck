import { decodeHtmlEntities, extractLinks, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const EMBED_URL_RE =
  /^https?:\/\/(?:www\.)?redditmedia\.com\/mediaembed\/([a-z0-9]+)(?:[/?#].*)?$/i;

function attribute(html: string, name: string): string | undefined {
  const match = new RegExp(`${name}="([^"]+)"`, "i").exec(html);
  return match ? match[1] : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "redditmedia-embed",
    name: "Reddit Media Embed",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?redditmedia\\.com/mediaembed/[a-z0-9]+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return EMBED_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const mediaId = EMBED_URL_RE.exec(url)?.[1];
    if (!mediaId) {
      throw new Error("invalid reddit media embed url");
    }
    // The bare domain redirects to the front page, so the www. host is required.
    const resp = await ctx.http.fetch(`https://www.redditmedia.com/mediaembed/${mediaId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || !resp.finalUrl.includes(mediaId)) {
      throw new Error("media not found");
    }

    const embedded =
      /<iframe[^>]*src="((?:https?:)?\/\/[^"]+)/i.exec(resp.text)?.[1] ??
      attribute(resp.text, "data-seek-preview-url") ??
      attribute(resp.text, "data-hls-url");
    if (embedded) {
      const resolved = resolveRelativeUrl(resp.finalUrl, decodeHtmlEntities(embedded));
      if (!resolved) {
        throw new Error("invalid embedded media url");
      }
      return [resolved];
    }

    // Externally hosted posts: every other link on the embed page is the content.
    const links = extractLinks(resp.text).filter(
      (link) => !link.includes("redditmedia.com/mediaembed/"),
    );
    if (links.length === 0) {
      throw new Error("media not found");
    }
    return links;
  },
});
