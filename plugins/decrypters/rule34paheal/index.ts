import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?rule34\\.paheal\\.net/post/(?:list/[\\w\\-.%!]+|view)/\\d+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://rule34.paheal.net";

export default defineDecrypterPlugin({
  manifest: {
    id: "rule34paheal",
    name: "Rule34 Paheal",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid rule34.paheal.net url");
    }
    const links: string[] = [];
    const seenPages = new Set<string>();
    let page: string | undefined = url;
    while (page) {
      const resp = await ctx.http.fetch(page);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410 || />\s*No Images Found\s*</.test(resp.text)) {
        if (links.length > 0) break;
        throw new Error("rule34.paheal.net: no images found");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`rule34.paheal.net returned HTTP ${resp.status}`);
      }
      let added = 0;
      for (const m of resp.text.matchAll(
        /https:\/\/\w+\.paheal-cdn\.net\/[a-f0-9]{2}\/[a-f0-9]{2}\/[a-f0-9]{32}/g,
      )) {
        if (!links.includes(m[0])) {
          links.push(m[0]);
          added++;
        }
      }
      if (links.length === 0) {
        throw new Error("rule34.paheal.net page has no images");
      }
      seenPages.add(page);
      const next = /href=["'](\/post\/[^"'<>]*)["'][^>]*>\s*Next\s*<\/a>/.exec(resp.text)?.[1];
      page = added > 0 && next && !seenPages.has(BASE + next) ? BASE + next : undefined;
    }
    return {
      packageName: /\/post\/list\/(.*?)\/\d+/.exec(url)?.[1],
      links,
    };
  },
});
