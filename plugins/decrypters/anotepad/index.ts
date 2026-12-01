import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?anotepad\\.com/notes/([a-z0-9]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINK_RE = /https?:\/\/[^\s"'<>]+/gi;

export default defineDecrypterPlugin({
  manifest: {
    id: "anotepad",
    name: "aNotepad",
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
    if (resp.status === 404 || /This note either is private or has been deleted/i.test(resp.text)) {
      throw new Error("note not found on anotepad");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`anotepad returned HTTP ${resp.status}`);
    }
    const body =
      /<div class\s*=\s*"plaintext[^"]*">([^<>]+)<\/div>/i.exec(resp.text)?.[1] ??
      /<div class\s*=\s*"richtext">([\s\S]*?)<\/div>/i.exec(resp.text)?.[1];
    if (body === undefined) {
      throw new Error("anotepad note without content");
    }
    // Visible link text only: hrefs go through the site's /link-check redirector.
    const text = decodeHtmlEntities(body.replace(/<[^>]*>/g, " "));
    const links = [...new Set((text.match(LINK_RE) ?? []).map((l) => l.replace(/[),.;]+$/, "")))];
    if (links.length === 0) {
      throw new Error("anotepad note contained no links");
    }
    const title = /<title>([^<]+?)\s*-\s*Online Notepad/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links,
    };
  },
});
