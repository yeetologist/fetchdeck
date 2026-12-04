import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?corenews\\.me/([A-Za-z0-9][A-Za-z0-9-]*)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /Es existiert kein Eintrag mit der ID/i;
const STATIC_PAGES = new Set([
  "advertise",
  "contact",
  "subscribe",
  "support-core-news",
  "core-news-sessions",
  "privacy-policy",
  "feed",
  "wp-json",
]);
const NON_FILE_HOSTS = [
  "reddit.com",
  "twitter.com",
  "x.com",
  "bsky.app",
  "facebook.com",
  "instagram.com",
  "youtube.com",
  "t.me",
];

export default defineDecrypterPlugin({
  manifest: {
    id: "corenews",
    name: "Core News",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const slug = URL_RE.exec(url)?.[1]?.toLowerCase();
    return slug !== undefined && !slug.startsWith("category") && !STATIC_PAGES.has(slug);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
      throw new Error("corenews post not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`corenews returned HTTP ${resp.status}`);
    }

    const links: string[] = [];
    for (const anchor of ctx.html.select(resp.text, ".entry-content a[href]")) {
      const href = anchor.attrs.href?.trim();
      if (!href || !/^https?:\/\//i.test(href)) {
        continue;
      }
      if (/^https?:\/\/(?:www\.)?corenews\.me\//i.test(href)) {
        continue;
      }
      const host = /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(href)?.[1]?.toLowerCase() ?? "";
      if (NON_FILE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
        continue;
      }
      if (!links.includes(href)) {
        links.push(href);
      }
    }
    if (links.length === 0) {
      throw new Error("corenews post contained no download links");
    }

    const title = /<h1[^>]*>([^<]+)<\/h1>/i.exec(resp.text)?.[1]?.trim();
    return { packageName: title, links };
  },
});
