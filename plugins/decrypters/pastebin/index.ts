import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?pastebin\\.com/(?:(?:download|raw)\\.php\\?i=|(?:raw|dl|print|report)/)?([0-9A-Za-z]{2,})/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINK_RE = /https?:\/\/[^\s"'<>]+/gi;

function linksIn(text: string): string[] {
  return [...new Set((text.match(LINK_RE) ?? []).map((l) => l.replace(/[),.;]+$/, "")))];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pastebin",
    name: "Pastebin",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const id = URL_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("unsupported pastebin URL");
    }
    // shortcut: reads /raw/ only, so paste titles and password-protected pastes are not handled; add when a link needs them.
    const resp = await ctx.http.fetch(`https://pastebin.com/raw/${id}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("paste not found on pastebin");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pastebin returned HTTP ${resp.status}`);
    }
    const links = linksIn(resp.text);
    if (links.length === 0) {
      throw new Error("pastebin paste contained no links");
    }
    return links;
  },
});
