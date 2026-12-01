import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

// Single broadcasts (`/<user>/<id>`) belong to the younow hoster.
const URL_PATTERN = "^https?://(?:www\\.)?younow\\.com/([^/?#]+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const PAGE_SIZE = 20;
// shortcut: stops after 50 pages (1000 items), raise if channels get larger.
const MAX_PAGES = 50;

interface Moment {
  readonly type?: string;
  readonly broadcastId?: number;
  readonly created?: number;
  readonly broadcastTitle?: string;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "younow-channel",
    name: "YouNow Channel",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const user = URL_RE.exec(url)?.[1];
    if (!user) {
      throw new Error("invalid younow channel url");
    }
    const infoResp = await ctx.http.fetch(
      `https://api.younow.com/php/api/broadcast/info/user=${user}/curId=0`,
    );
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    const userId = /"userId"\s*:\s*"?(\d+)/.exec(infoResp.text)?.[1];
    if (!userId) {
      throw new Error("younow user not found");
    }
    const links: DecryptedLink[] = [];
    const seen = new Set<number>();
    let before = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const resp = await ctx.http.fetch(
        `https://cdn.younow.com/php/api/moment/profile/channelId=${userId}/createdBefore=${before}/records=${PAGE_SIZE}`,
        {
          headers: {
            Accept: "application/json, text/plain, */*",
            Referer: `https://www.younow.com/${user}/channel`,
          },
        },
      );
      const items = parseJsonObject<{ items?: Moment[] }>(resp.text, "younow moments").items ?? [];
      let added = 0;
      for (const item of items) {
        if (item.type?.toLowerCase() !== "collection" || !item.broadcastId || !item.created) {
          continue;
        }
        if (seen.has(item.broadcastId)) {
          return { packageName: user, links };
        }
        seen.add(item.broadcastId);
        before = item.created;
        added++;
        const title = item.broadcastTitle?.trim();
        links.push({
          url: `https://www.younow.com/${user}/${item.broadcastId}`,
          filename: `${user}_${item.broadcastId}${title ? `_${title}` : ""}.mp4`,
        });
      }
      if (added === 0) {
        break;
      }
    }
    return { packageName: user, links };
  },
});
