import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { fetchPage } from "../../lib/tube.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.|[a-z]{2}\.)?pornhub(?:premium)?\.com\/album\/(\d+)/i;
const URL_PATTERN = URL_RE.source;
const MAX_PAGES = 50;

export default defineDecrypterPlugin({
  manifest: {
    id: "pornhub-album",
    name: "Pornhub album",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  // shortcut: free (non-premium) domain only, no account login; add one when a pornhub hoster with accounts exists.
  async decryptLinks(ctx, url) {
    const id = URL_RE.exec(url)?.[1] ?? "";
    let page = await fetchPage(ctx, `https://www.pornhub.com/album/${id}`, "pornhub");
    if (!page || /The photo is currently pending review/.test(page.text)) {
      throw new Error("album not found");
    }
    const name =
      /class="photoAlbumTitleV2">\s*([^<>"]*?)\s*</.exec(page.text)?.[1] ??
      /title>\s*([^<>"]*?)\s*<\/title>/.exec(page.text)?.[1] ??
      `pornhub.com album ${id}`;
    const links: { url: string; filename: string }[] = [];
    const seen = new Set<string>();
    for (let i = 0; page && i < MAX_PAGES; i++) {
      const text = page.text;
      const ids = [...text.matchAll(/"\/photo\/(\d+)"/g)].map((m) => m[1]);
      if (ids.length === 0) {
        throw new Error(
          text.includes("profile/private-lock.png")
            ? "private album (account required)"
            : "album has no photos",
        );
      }
      for (const pid of ids) {
        const gif = new RegExp(`${pid}">s*<div[^>]*class="gifStamp"`).test(text);
        links.push({
          url: `https://www.pornhub.com/photo/${pid}`,
          filename: `${pid}${gif ? ".mp4" : ".jpg"}`,
        });
      }
      const next = /"page_next"\s*>\s*<a\s*href\s*=\s*"(.*?)"/.exec(text)?.[1];
      if (!next || seen.has(next)) break;
      seen.add(next);
      const abs = resolveRelativeUrl(page.finalUrl, decodeHtmlEntities(next));
      page = abs ? await fetchPage(ctx, abs, "pornhub") : null;
    }
    return { packageName: decodeHtmlEntities(name).trim(), links };
  },
});
