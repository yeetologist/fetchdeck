import { parseJsonObject } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?(onf\\.ca|nfb\\.ca)/film/([a-z0-9_-]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

function parse(url: string): { host: string; id: string } {
  const m = URL_RE.exec(url);
  if (!m) {
    throw new Error("invalid onf/nfb film url");
  }
  return { host: m[1].toLowerCase(), id: m[2] };
}

async function fetchTitle(ctx: HostContext, url: string): Promise<string | null> {
  const { host, id } = parse(url);
  const resp = await ctx.http.fetch(
    `https://www.${host}/remote/services/oembed/?url=${encodeURIComponent(url)}&format=json`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  const title = parseJsonObject<{ title?: string }>(resp.text, "onf oembed").title;
  return `${title || id}.mp4`;
}

export default defineHosterPlugin({
  manifest: {
    id: "onf",
    name: "ONF / NFB",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const filename = await fetchTitle(ctx, url);
    return filename ? { state: "online", filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const filename = await fetchTitle(ctx, url);
    if (!filename) {
      throw new Error("film not found");
    }
    const { host, id } = parse(url);
    const player = await ctx.http.fetch(
      `https://www.${host}/film/${id}/embed/player/?player_mode=&embed_mode=0&context_type=film`,
    );
    if (player.status === 404) {
      throw new Error("film not found");
    }
    if (/id\s*=\s*"MESSAGE_GEOBLOCKED"/.test(player.text)) {
      throw new Error("geo-blocked");
    }
    const master = /"?source"?\s*:\s*["'](https?:\/\/[^<>"']+\.m3u8)/.exec(player.text)?.[1];
    if (!master) {
      throw new Error("onf player has no HLS source");
    }
    const playlist = await ctx.http.fetch(master);
    return { url: bestHlsUrl(master, playlist.text), filename };
  },
});
