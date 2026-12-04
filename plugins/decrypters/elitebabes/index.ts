import { decodeHtmlEntities, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?elitebabes\\.com/([a-z0-9-]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const IGNORE_PATH_RE =
  /^\/(?:18usc2257|advertisers|collections|community|contact|contribute|dmca|erotic-art-channels|explore|faves|history|leaderboard|models|pinboards|privacy-policy|random|search|tags|watch-later)(?:\/|$)/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "elitebabes",
    name: "EliteBabes",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (!URL_RE.test(url)) {
      return false;
    }
    const path = splitOriginAndPath(url)?.path ?? "/";
    return !IGNORE_PATH_RE.test(path);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid elitebabes.com url");
    }
    const path = splitOriginAndPath(url)?.path ?? "/";
    if (IGNORE_PATH_RE.test(path)) {
      return [];
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("elitebabes gallery not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`elitebabes returned HTTP ${resp.status}`);
    }

    const title = decodeHtmlEntities(match[1].replace(/-/g, " ").trim());
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (const m of resp.text.matchAll(/"(https?:\/\/[^"]+)"\s+data-width="\d+/gi)) {
      const imgUrl = decodeHtmlEntities(m[1]).trim();
      if (!seen.has(imgUrl)) {
        seen.add(imgUrl);
        links.push({ url: imgUrl });
      }
    }

    const videos: string[] = [];
    for (const m of resp.text.matchAll(
      /<source\s+src="(https?:\/\/[^"]+)"[^>]*type="video\/mp4/gi,
    )) {
      const videoUrl = decodeHtmlEntities(m[1]).trim();
      if (!seen.has(videoUrl)) {
        seen.add(videoUrl);
        videos.push(videoUrl);
      }
    }
    for (const videoUrl of videos) {
      links.push(
        videos.length === 1 ? { url: videoUrl, filename: `${title}.mp4` } : { url: videoUrl },
      );
    }

    if (links.length === 0) {
      for (const m of resp.text.matchAll(
        /"(https?:\/\/cdn\.[^/]+\/content\/\d+\/[\w-]+\.jpg)"/gi,
      )) {
        const thumbUrl = decodeHtmlEntities(m[1]).trim();
        if (!seen.has(thumbUrl)) {
          seen.add(thumbUrl);
          links.push({ url: thumbUrl });
        }
      }
    }

    if (links.length === 0) {
      throw new Error("elitebabes gallery has no media");
    }

    return {
      packageName: title.length > 0 ? title : undefined,
      links,
    };
  },
});
