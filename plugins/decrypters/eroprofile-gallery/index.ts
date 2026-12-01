import { decodeHtmlEntities } from "../../lib/common.ts";
import { ACCOUNT_RE, eroHeaders, eroTitle } from "../../lib/eroprofile.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?eroprofile\\.com/(?:[A-Za-z0-9_-]+$|m/(?:videos|photos)/albums?/[A-Za-z0-9_-]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://www.eroprofile.com";
const GONE_RE =
  />\s*Album not found\s*<|>\s*No photos found|>\s*No albums found|>\s*No videos found|>\s*You are not allowed to view this profile/;
const ITEM_RE = /<a href\s*=\s*"(\/m\/(?:videos|photos)\/view\/([A-Za-z0-9_-]+))"/g;
const ALBUM_RE = /<a href\s*=\s*"(\/m\/(?:videos|photos)\/albums?\/[A-Za-z0-9_-]+)"/g;
const MAX_PAGES = 100;

function packageName(text: string): string | undefined {
  let name = /Browse photos from album &quot;([^<>"]*?)&quot;</.exec(text)?.[1] ?? eroTitle(text);
  const by = />\s*by\s*<[^>]*>\s*<a\s*href[^>]*>\s*(.*?)\s*</.exec(text)?.[1];
  if (name && by) name = `${by}-${name}`;
  return name ? decodeHtmlEntities(name.replace(/\s*:\s*/g, "-")).trim() : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "eroprofile-gallery",
    name: "EroProfile gallery",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },
  canHandle: (url) => URL_RE.test(url),
  // shortcut: no account login in the crawler; private albums need the hoster's account.
  async decryptLinks(ctx, url) {
    const isProfile = /eroprofile\.com\/[A-Za-z0-9_-]+$/i.test(url);
    const isAlbums = /\/m\/(?:videos|photos)\/albums\//i.test(url);
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    const add = (path: string, filename?: string) => {
      const full = `${BASE}${path}`;
      if (seen.has(full)) return;
      seen.add(full);
      links.push(filename ? { url: full, filename } : full);
    };
    const done = new Set<string>();
    const left = ["1"];
    let name: string | undefined;
    while (left.length > 0 && done.size < MAX_PAGES) {
      const pnum = left.shift() ?? "1";
      if (done.has(pnum)) continue;
      done.add(pnum);
      const resp = await ctx.http.fetch(pnum === "1" ? url : `${url}?pnum=${pnum}`, {
        headers: eroHeaders(),
      });
      if (isChallenge(resp)) throw blockedError();
      const text = resp.text;
      if (resp.status === 403 || ACCOUNT_RE.test(text)) throw new Error("account required");
      if (resp.status === 404 || GONE_RE.test(text)) throw new Error("album not found");
      if (pnum === "1") name = packageName(text);
      for (const m of text.matchAll(/\?pnum=(\d+)"/g)) {
        if (!done.has(m[1]) && !left.includes(m[1])) left.push(m[1]);
      }
      if (!isProfile && !isAlbums) {
        for (const m of text.matchAll(ITEM_RE)) {
          add(m[1], `${m[2]}${m[1].includes("/m/videos") ? ".mp4" : ".jpg"}`);
        }
      }
      for (const m of text.matchAll(ALBUM_RE)) {
        if (!url.toLowerCase().includes(m[1].toLowerCase())) add(m[1]);
      }
      if (links.length === 0) throw new Error("no items found");
      if (isProfile) break;
    }
    return name && !isAlbums ? { packageName: name, links } : { links };
  },
});
