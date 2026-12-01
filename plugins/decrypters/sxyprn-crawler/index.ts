import { decodeHtmlEntities, extractLinks } from "../../lib/common.ts";
import { cleanTitle } from "../../lib/sxyprn.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

// Single posts go straight to the sxyprn hoster.
const URL_RE = /^https?:\/\/(?:www\.)?sxyprn\.(?:com|net)\/(?!post\/)(.+)/i;
const URL_PATTERN = "^https?://(?:www\\.)?sxyprn\\.(?:com|net)/.+";
const BASE = "https://sxyprn.com";

export default defineDecrypterPlugin({
  manifest: {
    id: "sxyprn-crawler",
    name: "SexyPorn pages",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  async decryptLinks(ctx, url) {
    const path = URL_RE.exec(url)?.[1] ?? "";
    const page = await fetchPage(ctx, `${BASE}/${path}`, "sxyprn");
    if (!page || /class='page_message'[^>]*>\s*Post Not Found/i.test(page.text)) {
      throw new Error("page not found");
    }
    const blog = /^blog\/[a-f0-9]{13}\/\d+\.html/i.test(path);
    const links: { url: string; filename?: string }[] = [];
    const seen = new Set<string>();
    const add = (u: string, filename?: string) => {
      if (!seen.has(u)) {
        seen.add(u);
        links.push(filename ? { url: u, filename } : { url: u });
      }
    };
    const postRe = blog
      ? /(<div class='post_el_small'>[\s\S]*?<\/div><\/div>)/g
      : /(<div class='post_el_small'>[\s\S]*?<\/span>\s*<\/div>\s*<\/a>\s*<\/div>)/g;
    for (const [, html = ""] of page.text.matchAll(postRe)) {
      if (!html.includes("post_vid_thumb")) continue;
      const hits = blog
        ? [
            [
              /href='(\/post\/[a-fA-F0-9]{13}(?:\.html)?)/.exec(html)?.[1],
              /data-title='([^']+)' /.exec(html)?.[1],
            ],
          ]
        : [
            ...html.matchAll(
              /href=["'](\/post\/[a-fA-F0-9]{13}(?:\.html)?)[^<>]*?title='([\s\S]*?)'/g,
            ),
          ].map((m) => [m[1], m[2]]);
      for (const [post, text] of hits) {
        if (!post || text === undefined) continue;
        const raw = decodeHtmlEntities(text).trim();
        add(`${BASE}${post}`, safeName(cleanTitle(raw), post.slice(6, 19), ".mp4"));
        for (const ext of extractLinks(raw)) add(ext);
      }
    }
    // shortcut: like the site crawler, emits the other listing pages as links instead of walking them.
    if (!blog && !/[?&]page=\d+/.test(path) && links.length > 0) {
      for (const [, p = ""] of page.text.matchAll(/<a href=["'](\/[^/]*?\.html\?page=\d+)/g)) {
        if (`${BASE}${p}` !== url) add(`${BASE}${p}`);
      }
    }
    if (links.length === 0) throw new Error("no video posts found");
    return { packageName: /\/?([^/]*?)\.html/.exec(path)?.[1] ?? path, links };
  },
});
