import { resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_RE = /^https?:\/\/(?:www\.)?gamestar\.de\/videos\/.+/i;

export default defineDecrypterPlugin({
  manifest: {
    id: "gamestar",
    name: "GameStar Video Crawler",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?gamestar\\.de/videos/.+"],
  },

  canHandle(url: string): boolean {
    return VIDEO_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url: string) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gamestar returned HTTP ${resp.status}`);
    }

    const links: Array<{ url: string; filename?: string }> = [];

    // Extract video media URLs: single-quoted and double-quoted paths on /videos/media
    const mediaRefs = [...resp.text.matchAll(/['"](\/videos\/media[^'"]+)['"]/g)];
    for (const m of mediaRefs) {
      const resolved = resolveRelativeUrl(url, m[1]);
      if (resolved && !links.some((l) => l.url === resolved)) {
        links.push({ url: resolved });
      }
    }

    // Extract dailymotion dmId
    const dmMatch = resp.text.match(/"dmId"\s*:\s*"(\w+)"/);
    if (dmMatch) {
      const dmUrl = `https://www.dailymotion.com/video/${dmMatch[1]}`;
      if (!links.some((l) => l.url === dmUrl)) {
        links.push({ url: dmUrl });
      }
    }

    // Extract <content> XML URLs (e.g. JW Player)
    const contentMatch = resp.text.match(/<content\s+url="(https?:\/\/[^"]+)"\s+type="video/i);
    if (contentMatch) {
      if (!links.some((l) => l.url === contentMatch[1])) {
        links.push({ url: contentMatch[1] });
      }
    }

    if (links.length === 0) {
      throw new Error("no media found on gamestar page");
    }

    const titleMatch = resp.text.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i);
    const pkgName = titleMatch?.[1]?.trim() || "GameStar Video";

    return { packageName: pkgName, links };
  },
});
