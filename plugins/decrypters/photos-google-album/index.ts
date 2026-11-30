import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

// Supported: `photos.google.com/share/<id>?key=<key>` and `photos.app.goo.gl/<short>`
// (the goo.gl shortener redirects to the share page).
const URL_PATTERN =
  "^https?://(?:photos\\.google\\.com/share/[A-Za-z0-9\\-_]+\\?key=[A-Za-z0-9\\-_]+|photos\\.app\\.goo\\.gl/[A-Za-z0-9]+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const ID_RE = /\["([A-Za-z0-9\-_]{22,})",\["https/g;
const TITLE_OG_RE = /property="og:title"\s+content="([^"]+)"/i;
const TITLE_META_RE =
  /<title>(?:Shared album\s*-\s*)?[A-Za-z0-9 ]+ – ([^<>"]+?)\s*-\s*Google (?:Ph|F)otos<\/title>/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "photos-google-album",
    name: "Google Photos Albums",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url, {
      headers: { "Accept-Language": "en-gb, en;q=0.8" },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || />Album is empty</i.test(resp.text)) {
      throw new Error("album not found on google photos");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`google photos returned HTTP ${resp.status}`);
    }

    const pageUrl = resp.finalUrl || url;
    // The share page embeds photo ids inside a JS array — pick them.
    const ids: string[] = [];
    for (const match of resp.text.matchAll(ID_RE)) {
      ids.push(match[1]);
    }
    if (ids.length === 0) {
      throw new Error("google photos album contained no items");
    }

    // Extract share id + key from the URL (or from the page after redirect).
    const shareMatch = /\/share\/([A-Za-z0-9\-_]+)\?key=([A-Za-z0-9\-_]+)/i.exec(pageUrl);
    const shareId = shareMatch?.[1] ?? /\/share\/([A-Za-z0-9\-_]+)/i.exec(pageUrl)?.[1];
    const shareKey = shareMatch?.[2] ?? /[?&]key=([A-Za-z0-9\-_]+)/i.exec(pageUrl)?.[1];
    if (!shareId || !shareKey) {
      throw new Error("google photos share link missing share id or key");
    }

    const links: DecryptedLink[] = ids.map((photoId) => ({
      url: `https://photos.google.com/share/${shareId}/photo/${photoId}?key=${shareKey}`,
      filename: photoId,
    }));

    const ogTitle = TITLE_OG_RE.exec(resp.text)?.[1] ?? TITLE_META_RE.exec(resp.text)?.[1];
    const packageName = ogTitle ? decodeHtmlEntities(ogTitle).trim() || shareId : shareId;

    return { packageName, links };
  },
});
