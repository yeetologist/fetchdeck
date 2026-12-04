import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?imgbox\\.com/g/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "imgbox-gallery",
    name: "ImgBox Gallery",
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
      throw new Error("invalid imgbox gallery url");
    }
    const galleryId = match[1];
    const resp = await ctx.http.fetch(`https://imgbox.com/g/${galleryId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.status === 410 ||
      resp.finalUrl.includes("imgbox.com/login") ||
      />\s*The page you (?:are|were) looking for/i.test(resp.text) ||
      /The specified gallery could not be found|\b0 images<\/h1>/i.test(resp.text)
    ) {
      throw new Error("imgbox gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`imgbox gallery returned HTTP ${resp.status}`);
    }

    const h1 = ctx.html.select(resp.text, "h1")[0]?.text.trim();
    const cleanedTitle = h1
      ? decodeHtmlEntities(h1)
          .replace(/\s*-\s*\d+\s+images$/i, "")
          .trim()
      : "";
    const packageName = cleanedTitle || `imgbox gallery ${galleryId}`;

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const m of resp.text.matchAll(
      /<a\s+href=(["'])\/([A-Za-z0-9]+)\1><img\s+alt=(["'])\2[^'"]*\3/gi,
    )) {
      const uid = m[2];
      if (seen.has(uid)) {
        continue;
      }
      seen.add(uid);
      links.push({ url: `https://imgbox.com/${uid}` });
    }

    if (links.length === 0) {
      throw new Error("no images found in imgbox gallery");
    }
    return { packageName, links };
  },
});
