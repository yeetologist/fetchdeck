import { parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const EPISODE_URL_RE = /^https?:\/\/(?:www\.)?gronkh\.tv\/(?:watch\/stream|streams)\/(\d+)/i;
const API_BASE = "https://api.gronkh.tv/v1/video";
const API_HEADERS = { Origin: "https://www.gronkh.tv", Referer: "https://www.gronkh.tv" };

async function readJson<T>(ctx: HostContext, url: string, label: string): Promise<T> {
  const resp = await ctx.http.fetch(url, { headers: API_HEADERS });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error(`${label} not found`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`${label} returned HTTP ${resp.status}`);
  }
  return parseJsonObject<T>(resp.text, label);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gronkh",
    name: "Gronkh.tv",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?gronkh\\.tv/(?:watch/stream|streams)/\\d+"],
  },

  canHandle(url: string): boolean {
    return EPISODE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const episode = EPISODE_URL_RE.exec(url)?.[1];
    if (!episode) {
      throw new Error("invalid gronkh url");
    }
    const info = await readJson<{ readonly title?: string }>(
      ctx,
      `${API_BASE}/info?episode=${episode}`,
      "gronkh info",
    );
    const playlist = await readJson<{ readonly playlist_url?: string }>(
      ctx,
      `${API_BASE}/playlist?episode=${episode}`,
      "gronkh playlist",
    );
    if (!info.title || !playlist.playlist_url) {
      throw new Error("gronkh episode not found");
    }
    return {
      packageName: info.title,
      links: [
        {
          url: playlist.playlist_url,
          filename: safeName(info.title, `gronkh-${episode}`, ".mp4"),
        },
      ],
    };
  },
});
