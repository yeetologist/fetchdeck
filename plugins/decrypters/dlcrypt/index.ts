import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?dlcrypt\\.net/(gets|views)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /Link Removed or Expaired/i;

function pageUrl(type: string, id: string): string {
  return `https://dlcrypt.net/${type}/${id}`;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dlcrypt",
    name: "DLCrypt",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid dlcrypt url");
    }
    const id = match[2];

    let currentUrl = pageUrl(match[1].toLowerCase(), id);
    let resp = await ctx.http.fetch(currentUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("dlcrypt link not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dlcrypt returned HTTP ${resp.status}`);
    }

    if (match[1].toLowerCase() === "gets") {
      const viewsPath = /\/views\/[A-Za-z0-9]+/.exec(resp.text)?.[0];
      if (!viewsPath) {
        throw new Error("dlcrypt review step not found");
      }
      currentUrl = resolveRelativeUrl(currentUrl, viewsPath) ?? `https://dlcrypt.net${viewsPath}`;
      resp = await ctx.http.fetch(currentUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
        throw new Error("dlcrypt link not found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`dlcrypt returned HTTP ${resp.status}`);
      }
    }

    const passwordForm = ctx.html
      .select(resp.text, "form")
      .find((form) => /name=["']pass["']/i.test(form.html));
    if (passwordForm) {
      throw new Error("dlcrypt link is password protected");
    }

    const pageHost = /^https?:\/\/([^/?#]+)/i.exec(currentUrl)?.[1]?.toLowerCase() ?? "";
    const links: string[] = [];
    for (const anchor of ctx.html.select(resp.text, "a[target=_blank]")) {
      const href = anchor.attrs.href?.trim();
      if (!href || !/^https?:\/\//i.test(href)) {
        continue;
      }
      const target = decodeHtmlEntities(href);
      const targetHost = /^https?:\/\/([^/?#]+)/i.exec(target)?.[1]?.toLowerCase();
      if (targetHost === pageHost) {
        continue;
      }
      if (!links.includes(target)) {
        links.push(target);
      }
    }
    if (links.length === 0) {
      throw new Error("dlcrypt page contained no download links");
    }
    return links;
  },
});
