import { parseJsonObject } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import { defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const PLAYER_RE =
  /^https?:\/\/players\.brightcove\.net\/(\d+)\/([A-Za-z0-9_-]+)\/(?:index(?:\.min)?\.html)?(?:[/?#].*)?$/i;
const PLAYBACK_RE =
  /^https?:\/\/edge\.api\.brightcove\.com\/playback\/v1\/accounts\/(\d+)\/videos\/([^/?#]+)/i;

interface Source {
  readonly src?: string;
  readonly type?: string;
  readonly width?: number;
  readonly height?: number;
  readonly size?: number;
  readonly codec?: string;
}

interface Playback {
  readonly name?: string;
  readonly created_at?: string;
  readonly id?: string;
  readonly link?: { readonly url?: string };
  readonly sources?: readonly Source[];
}

function queryParam(url: string, name: string): string | null {
  const match = new RegExp(`[?&]${name}=([^&#]+)`, "i").exec(url);
  return match ? match[1] : null;
}

function publisherFromLink(playback: Playback, fallback: string): string {
  const link = playback.link?.url;
  const host = link ? /^https?:\/\/(?:www\.)?([^/?#]+)/i.exec(link)?.[1] : null;
  return host ? host.replace(/\./g, "_") : fallback;
}

async function policyKey(ctx: HostContext, accountId: string, playerId: string): Promise<string> {
  const resp = await ctx.http.fetch(
    `https://players.brightcove.net/${accountId}/${playerId}/index.min.js`,
  );
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`brightcove player returned HTTP ${resp.status}`);
  }
  const match = /"policyKey"\s*:\s*"([^"]+)"/i.exec(resp.text);
  if (!match) {
    throw new Error("brightcove player has no policy key");
  }
  return match[1];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "brightcove",
    name: "Brightcove",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://players\\.brightcove\\.net/\\d+/[A-Za-z0-9_-]+/",
      "^https?://edge\\.api\\.brightcove\\.com/playback/v1/accounts/\\d+/videos/",
    ],
  },

  canHandle(url: string): boolean {
    return PLAYER_RE.test(url) || PLAYBACK_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const player = PLAYER_RE.exec(url);
    const playbackUrl = PLAYBACK_RE.exec(url);
    let accountId: string;
    let videoId: string;
    let headers: Record<string, string> = { Accept: "application/json" };

    if (player) {
      accountId = player[1];
      const fromQuery = queryParam(url, "videoId");
      if (!fromQuery) {
        throw new Error("brightcove player url has no videoId");
      }
      videoId = decodeURIComponent(fromQuery);
      const key = await policyKey(ctx, accountId, player[2]);
      headers = { Accept: `application/json;pk=${key}` };
    } else if (playbackUrl) {
      accountId = playbackUrl[1];
      videoId = playbackUrl[2];
    } else {
      throw new Error("unsupported brightcove url");
    }

    const api = `https://edge.api.brightcove.com/playback/v1/accounts/${accountId}/videos/${videoId}`;
    const resp = await ctx.http.fetch(api, { headers });
    if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
      throw new Error("brightcove video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`brightcove playback returned HTTP ${resp.status}`);
    }
    const playback = parseJsonObject<Playback>(resp.text, "brightcove");

    const name = playback.name?.trim() || videoId;
    const date = (playback.created_at ?? "").slice(0, 10);
    const publisher = publisherFromLink(playback, "brightcove");
    const base = [date, publisher, name].filter((part) => part.length > 0).join("_");

    const sources = playback.sources ?? [];
    const progressive = sources
      .filter(
        (s) =>
          typeof s.src === "string" &&
          /^https?:/i.test(s.src) &&
          !/mpegurl/i.test(s.type ?? "") &&
          !/\.m3u8/i.test(s.src) &&
          (s.width ?? 0) > 0 &&
          (s.height ?? 0) > 0,
      )
      .sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || (b.height ?? 0) - (a.height ?? 0));

    if (progressive.length > 0) {
      const best = progressive[0];
      const codec = best.codec ?? "h264";
      return {
        packageName: base,
        links: [
          {
            url: best.src ?? "",
            filename: `${base}_${best.width}x${best.height}_${codec}.mp4`,
            sizeBytes: best.size || undefined,
          },
        ],
      };
    }

    const hls = sources.find(
      (s) => typeof s.src === "string" && (/mpegurl/i.test(s.type ?? "") || /\.m3u8/i.test(s.src)),
    );
    if (!hls?.src) {
      throw new Error("brightcove video has no progressive or HLS source");
    }
    const master = await ctx.http.fetch(hls.src);
    if (master.status < 200 || master.status >= 300) {
      throw new Error(`brightcove hls master returned HTTP ${master.status}`);
    }
    return {
      packageName: base,
      links: [{ url: bestHlsUrl(hls.src, master.text), filename: `${base}.mp4` }],
    };
  },
});
