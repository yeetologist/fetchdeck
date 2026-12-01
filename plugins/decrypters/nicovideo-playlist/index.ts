import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const MYLIST_URL_RE =
  /^https?:\/\/(?:www\.)?nicovideo\.jp\/(?:user\/\d+\/)?mylist\/(\d+)(?:[/?#].*)?$/i;
const WATCH_ID_RE = /nicovideo\.jp\/watch\/((?:[a-z]{2})?\d+)/g;

export default defineDecrypterPlugin({
  manifest: {
    id: "nicovideo-playlist",
    name: "Niconico My List",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?nicovideo\\.jp/(?:user/\\d+/)?mylist/\\d+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return MYLIST_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (/>\s*This My List is set as private/i.test(resp.text)) {
      throw new Error("this My List is private and needs a niconico account");
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("My List not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`nicovideo returned HTTP ${resp.status}`);
    }

    const videoIds: string[] = [];
    for (const match of resp.text.matchAll(WATCH_ID_RE)) {
      if (!videoIds.includes(match[1])) {
        videoIds.push(match[1]);
      }
    }
    if (videoIds.length === 0) {
      throw new Error("no videos found in this My List");
    }

    const name = /MylistGroup\.preloadSingle\(\d+,\s*\{[\s\S]*?name:\s*"([^<>"]*)"/.exec(
      resp.text,
    )?.[1];
    return {
      packageName: name ? decodeHtmlEntities(name).trim() : undefined,
      links: videoIds.map((id) => `https://www.nicovideo.jp/watch/${id}`),
    };
  },
});
