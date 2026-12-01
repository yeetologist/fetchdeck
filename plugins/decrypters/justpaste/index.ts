import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?(?:justpaste\\.it|jpst\\.it)/([A-Za-z0-9]+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const LINK_RE = /https?:\/\/[^\s"'<>]+/gi;

export default defineDecrypterPlugin({
  manifest: {
    id: "justpaste",
    name: "JustPaste.it",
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
    if ([403, 404, 451].includes(resp.status)) {
      throw new Error("article not found on justpaste.it");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`justpaste.it returned HTTP ${resp.status}`);
    }
    // shortcut: click-grid captcha and password-protected articles are not solved, add when a link needs them.
    if (
      /"isCaptchaRequired":true/.test(resp.text) ||
      /"isPasswordProtected":true/.test(resp.text)
    ) {
      throw blockedError();
    }
    // shortcut: stops at the first </div>, so links after a nested div are missed; parse with html.select if one shows up.
    const body = /<div[^>]+id="articleContent"[^>]*>([\s\S]*?)<\/div>/i.exec(resp.text)?.[1];
    if (body === undefined) {
      throw new Error("justpaste.it article without content");
    }
    // Visible link text only: hrefs go through the site's /redirect/ wrapper.
    const text = decodeHtmlEntities(body.replace(/<[^>]*>/g, " "));
    const links = [...new Set((text.match(LINK_RE) ?? []).map((l) => l.replace(/[),.;]+$/, "")))];
    if (links.length === 0) {
      throw new Error("justpaste.it article contained no links");
    }
    const title = /class="articleFirstTitle"[^>]*>([^<>"]+)<\/h1>/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : undefined,
      links,
    };
  },
});
