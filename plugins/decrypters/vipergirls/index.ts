import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?(?:vipergirls|viper)\\.to/threads/(\\d+)[^?#]*";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OWN_RE = /^https?:\/\/(?:www\.)?(?:vipergirls|viper)\.to\//i;
// shortcut: caps pagination at 50 pages, raise if huge threads matter.
const MAX_PAGES = 50;

export default defineDecrypterPlugin({
  manifest: {
    id: "vipergirls",
    name: "ViperGirls",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const threadId = URL_RE.exec(url)?.[1] ?? "";
    const postId = /[?&#](?:p=|post)(\d+)/i.exec(url)?.[1];
    const origin = /^https?:\/\/[^/]+/i.exec(url)?.[0].replace(/^http:/i, "https:") ?? "";
    const links = new Set<string>();
    let pageUrl: string | undefined = url.replace(/^http:\/\//i, "https://");
    for (let page = 1; pageUrl !== undefined && page <= MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(pageUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.text.includes('class="standard_error"')) {
        throw new Error("thread not found on vipergirls.to");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`vipergirls.to returned HTTP ${resp.status}`);
      }
      for (const m of resp.text.matchAll(
        /id="post_message_(\d+)"[\s\S]*?<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi,
      )) {
        if (postId !== undefined && m[1] !== postId) {
          continue;
        }
        for (const a of (m[2] ?? "").matchAll(/<a href="(https?:\/\/[^"]+)"/gi)) {
          const link = decodeHtmlEntities(a[1] ?? "");
          if (!OWN_RE.test(link)) {
            links.add(link);
          }
        }
      }
      const next = new RegExp(
        `"((?:${origin}/)?threads/${threadId}[^/"]*/page${page + 1}[^"]*)"`,
      ).exec(resp.text)?.[1];
      pageUrl =
        postId === undefined && next !== undefined
          ? (resolveRelativeUrl(`${origin}/`, decodeHtmlEntities(next)) ?? undefined)
          : undefined;
    }
    if (links.size === 0) {
      throw new Error("vipergirls.to thread contained no links");
    }
    return [...links];
  },
});
