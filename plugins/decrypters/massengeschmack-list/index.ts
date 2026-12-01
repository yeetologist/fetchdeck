import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PLAY_RE = /^https?:\/\/(?:www\.)?massengeschmack\.tv\/(?:play|clip)\/([a-z0-9-]+)/i;
const LIVE_RE = /^https?:\/\/(?:www\.)?massengeschmack\.tv\/live\/([a-z0-9-]+)/i;

function extractVideoId(url: string): string | null {
  return PLAY_RE.exec(url)?.[1] ?? LIVE_RE.exec(url)?.[1] ?? null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "massengeschmack-list",
    name: "Massengeschmack TV Crawler",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?massengeschmack\\.tv/(?:play|clip)/[a-z0-9-]+",
      "^https?://(?:www\\.)?massengeschmack\\.tv/live/[a-z0-9-]+",
    ],
  },

  canHandle(url: string): boolean {
    return PLAY_RE.test(url) || LIVE_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url: string) {
    const videoId = extractVideoId(url);
    if (!videoId) {
      throw new Error("invalid massengeschmack.tv url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      /(?:Clip nicht gefunden|Error 404|Die angeforderte Seite wurde nicht gefunden)/i.test(
        resp.text,
      )
    ) {
      throw new Error("clip not found");
    }

    const links: Array<{ url: string; filename?: string }> = [];

    // Try HLS m3u8 first.
    const hlsMatch = resp.text.match(
      /type="application\/x-mpegurl" src="(https?:\/\/[^"]+\.m3u8)"/i,
    );
    if (hlsMatch) {
      links.push({ url: hlsMatch[1] });
    }

    // Try MEDIA JSON array.
    const mediaJsonMatch = resp.text.match(/MEDIA[\t\n\r ]*=[\t\n\r ]*(\[[^\]]*\])/);
    if (mediaJsonMatch) {
      try {
        const mediaEntries: Array<{ src?: string }> = JSON.parse(mediaJsonMatch[1]);
        for (const entry of mediaEntries) {
          if (entry.src) {
            const resolved = resolveRelativeUrl(url, entry.src) ?? entry.src;
            links.push({ url: resolved });
          }
        }
      } catch {
        // non-JSON, skip
      }
    }

    // Try dl links from HTML.
    const dlLinks = resp.text.match(/\/dl\/[^"<>\s]+/gi);
    if (dlLinks) {
      for (const dl of dlLinks) {
        const resolved = resolveRelativeUrl(url, dl);
        if (resolved && !links.some((l) => l.url === resolved)) {
          links.push({ url: resolved });
        }
      }
    }

    // Try video/webm and video/mp4 src attributes.
    for (const fmt of ["webm", "mp4"]) {
      const re = new RegExp(`type="video/${fmt}"\\s+src="(https?://[^"]+\\.${fmt})"`, "i");
      const m = resp.text.match(re);
      if (m) {
        const resolved = resolveRelativeUrl(url, m[1]) ?? m[1];
        if (!links.some((l) => l.url === resolved)) {
          links.push({ url: resolved });
        }
      }
    }

    // Live: adaptive m3u8.
    const liveHls = resp.text.match(/"(https?:\/\/dl\.massengeschmack\.tv\/live\/[^"]+\.m3u8)"/i);
    if (liveHls && !links.some((l) => l.url === liveHls[1])) {
      links.push({ url: liveHls[1] });
    }

    if (links.length === 0) {
      // Fallback: use the /dlr/<id>/best.mp4 API.
      links.push({ url: `https://massengeschmack.tv/dlr/${videoId}/best.mp4` });
    }

    // Try to extract title from page.
    let pkgName = videoId;
    const channelMatch = resp.text.match(/href="\/mag-cover\.php[^"]+">([^<"]+)</i);
    if (channelMatch) {
      pkgName = decodeHtmlEntities(channelMatch[1].trim());
      const epNum = resp.text.match(/class="active"><span>(?:Folge\s+)?(\d+)/i);
      if (epNum) {
        pkgName += ` ${epNum[1]}`;
      }
    }

    return { packageName: pkgName, links };
  },
});
