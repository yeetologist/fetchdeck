import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?paste2\\.org/([A-Za-z0-9]+)/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINK_RE = /https?:\/\/[^\s"'<>]+/gi;

function linksIn(text: string): string[] {
  return [...new Set((text.match(LINK_RE) ?? []).map((l) => l.replace(/[),.;]+$/, "")))];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "paste2",
    name: "Paste2",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"));
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("paste not found on paste2.org");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`paste2.org returned HTTP ${resp.status}`);
    }
    const code = /<ol class=.highlight code.[^>]*>([\s\S]*?)<\/ol>/i.exec(resp.text)?.[1];
    if (code === undefined) {
      throw new Error("paste2.org page without paste content");
    }
    const links = linksIn(decodeHtmlEntities(code.replace(/<[^>]*>/g, " ")));
    if (links.length === 0) {
      throw new Error("paste2.org paste contained no links");
    }
    return links;
  },
});
