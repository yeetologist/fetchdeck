import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

// shortcut: post images only; the full video/archive sits behind an image CAPTCHA + reCAPTCHA, not crawled.
const URL_PATTERN = "^https?://(?:[a-z0-9-]+\\.)?ffetish\\.(?:photos|video)/\\d+[a-z0-9-]+\\.html$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "ffetish",
    name: "FFetish",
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
    if (resp.status === 404) {
      throw new Error("ffetish post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`ffetish returned HTTP ${resp.status}`);
    }
    const origin = /^https?:\/\/[^/]+/.exec(resp.finalUrl || url)?.[0] ?? "";
    // The post body runs from the first lazy image to the comment form; related posts follow it.
    const body = /class="lazy"([\s\S]*?)class="ui-form"/.exec(resp.text)?.[1] ?? resp.text;
    const links = [
      ...new Set(
        [...body.matchAll(/data-src="(\/uploads\/posts\/[^"]+)"/g)].map((m) => origin + m[1]),
      ),
    ];
    if (links.length === 0) {
      throw new Error("no images found in ffetish post");
    }
    const title = /og:title" content="([^"]+)"/.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links,
    };
  },
});
