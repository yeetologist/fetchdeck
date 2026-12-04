import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)?(?:topky\\.sk|zoznam\\.sk)/cl?/(\\d+)/(?:(\\d+)/)?([a-zA-Z0-9-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

export default defineDecrypterPlugin({
  manifest: {
    id: "topky",
    name: "Topky.sk",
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
      throw new Error("invalid topky.sk url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("topky.sk article not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`topky.sk returned HTTP ${resp.status}`);
    }

    const finalClean = resp.finalUrl.split(/[?#]/)[0].replace(/\/$/, "");
    const slug = finalClean.slice(finalClean.lastIndexOf("/") + 1) || match[3];
    const title = slug.replace(/-/g, " ").trim();
    const contentId = match[2] ?? match[1];

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    const addUrl = (rawUrl: string, filename?: string) => {
      const clean = decodeHtmlEntities(rawUrl).trim();
      if (!clean || seen.has(clean)) {
        return;
      }
      seen.add(clean);
      links.push(filename ? { url: clean, filename } : { url: clean });
    };

    for (const m of resp.text.matchAll(/fo\.addVariable\(\s*"file"\s*,\s*"([^"]+)"\s*\)/g)) {
      addUrl(m[1]);
    }
    for (const m of resp.text.matchAll(
      /"https?:\/\/(?:www\.)?youtube\.com\/(?:v|embed)\/([\w-]+)"/gi,
    )) {
      addUrl(`https://www.youtube.com/watch?v=${m[1]}`);
    }
    for (const m of resp.text.matchAll(/data-instgrm-permalink="(https?:\/\/[^"]+)"/gi)) {
      addUrl(m[1]);
    }
    for (const m of resp.text.matchAll(/"(https?:\/\/img\.[^/]+\/spuntik\/big\/[^"]+)"/gi)) {
      addUrl(m[1]);
    }
    for (const m of resp.text.matchAll(/<source[^>]+src="(https?:\/\/[^"<>]+)"/gi)) {
      addUrl(m[1]);
    }
    for (const m of resp.text.matchAll(/(https?:\/\/img\.topky\.sk\/video\/\d+\/master\.m3u8)/gi)) {
      addUrl(m[1]);
    }
    if (/class=["'][^"']*box-audio-content/i.test(resp.text)) {
      addUrl(`https://img.topky.sk/audio/${contentId}.mp3`, `${contentId}_${title}.mp3`);
    }

    if (links.length === 0) {
      throw new Error("topky.sk article has no supported media links");
    }

    return {
      packageName: title.length > 0 ? title : undefined,
      links,
    };
  },
});
