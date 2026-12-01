import { decodeHtmlEntities } from "../../lib/common.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?fullporner\\.com/watch/([a-f0-9]{24})";
const URL_RE = new RegExp(URL_PATTERN, "i");
const HEADERS = { Referer: "https://fullporner.com/" };
const PLAYER_RE = /src="(?:https?:)?\/\/(?:www\.)?fullporner\.com\/player\/([a-z0-9]+)\/(\d+)"/i;

interface Video {
  url: string;
  filename: string;
}

// The player reverses the id and encodes available heights as a bitmask (1=360 .. 8=1080).
async function video(ctx: HostContext, url: string): Promise<Video | null> {
  const page = await ctx.http.fetch(url);
  const player = PLAYER_RE.exec(page.text);
  if (page.status === 404 || !player) {
    return null;
  }
  const id = [...(player[1] ?? "")].reverse().join("");
  const mask = Number(player[2]);
  const height = [1080, 720, 480, 360].find((_, i) => mask & (8 >> i));
  if (!height) {
    return null;
  }
  const title = /class="single-video-title[^"]*">\s*<h2>([^<]+)<\/h2>/.exec(page.text)?.[1];
  const name = title
    ? decodeHtmlEntities(title)
        .trim()
        .replace(/[\\/:*?"<>|]/g, "_")
    : id;
  return {
    url: `https://xiaoshenke.net/vid/${id}/${height}`,
    filename: `${name}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "fullporner",
    name: "Fullporner",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const v = await video(ctx, url);
    return v ? { state: "online", filename: v.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const v = await video(ctx, url);
    if (!v) {
      throw new Error("video not found on fullporner");
    }
    return { url: v.url, filename: v.filename, headers: HEADERS };
  },
});
