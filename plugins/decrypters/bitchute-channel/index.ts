import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.|old\\.)?bitchute\\.com/channel/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VIDEOS_API = "https://api.bitchute.com/api/beta/channel/videos";
const PER_REQUEST = 10;
// shortcut: cap a channel crawl at 50 pages (500 videos); raise if one needs more.
const MAX_PAGES = 50;

interface ChannelPage {
  readonly videos?: readonly {
    readonly video_id?: string;
    readonly video_name?: string;
  }[];
}

function channelName(html: string): string | undefined {
  const raw = /itemprop="name" content="([^"]+)"/i.exec(html)?.[1];
  return raw ? decodeHtmlEntities(raw).trim() : undefined;
}

async function page(ctx: HostContext, id: string, offset: number): Promise<ChannelPage> {
  const resp = await ctx.http.fetch(VIDEOS_API, {
    method: "POST",
    headers: { Accept: "application/json, text/plain, */*", "Content-Type": "application/json" },
    body: JSON.stringify({ channel_id: id, limit: PER_REQUEST, offset }),
  });
  if (resp.status === 403) {
    throw new Error("bitchute channel is geo-blocked");
  }
  if (resp.status === 404) {
    throw new Error("bitchute channel not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bitchute channel returned HTTP ${resp.status}`);
  }
  return parseJsonObject<ChannelPage>(resp.text, "bitchute channel");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "bitchute-channel",
    name: "BitChute Channel",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const id = URL_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("invalid bitchute channel url");
    }
    const landing = await ctx.http.fetch(url);
    if (isChallenge(landing)) {
      throw blockedError();
    }
    if (landing.status === 404) {
      throw new Error("bitchute channel not found");
    }
    if (/This channel is blocked under the following Community Guideline/i.test(landing.text)) {
      throw new Error("bitchute channel not found");
    }
    if (/This channel is unavailable at your location/i.test(landing.text)) {
      throw new Error("bitchute channel is geo-blocked");
    }
    const name = channelName(landing.text) ?? id;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < MAX_PAGES; index++) {
      const data = await page(ctx, id, index * PER_REQUEST);
      const videos = data.videos ?? [];
      let added = 0;
      for (const video of videos) {
        const videoId = video.video_id;
        if (!videoId || !seen.add(videoId)) {
          continue;
        }
        links.push({
          url: `https://www.bitchute.com/video/${videoId}`,
          filename: safeName(video.video_name, videoId, ".mp4"),
        });
        added++;
      }
      if (videos.length < PER_REQUEST || added === 0) {
        break;
      }
    }
    if (links.length === 0) {
      throw new Error("bitchute channel has no videos");
    }
    return { packageName: name, links };
  },
});
