import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?textup\\.fr/([A-Za-z0-9]+)/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINK_RE = /https?:\/\/[^\s"'<>]+/gi;

function linksIn(text: string): string[] {
  return [...new Set((text.match(LINK_RE) ?? []).map((l) => l.replace(/[),.;]+$/, "")))];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "textup",
    name: "TextUp",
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
      throw new Error("text not found on textup.fr");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`textup.fr returned HTTP ${resp.status}`);
    }
    const body = /<div id="page-inner">([\s\S]*?)id="dialog-edit"/i.exec(resp.text)?.[1];
    if (body === undefined) {
      throw new Error("textup.fr page without text content");
    }
    const links = linksIn(decodeHtmlEntities(body.replace(/<[^>]*>/g, " ")));
    if (links.length === 0) {
      throw new Error("textup.fr text contained no links");
    }
    return links;
  },
});
