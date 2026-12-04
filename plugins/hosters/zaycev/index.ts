import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?zaycev\\.net/pages/\\d+/(\\d+)\\.shtml(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TrackMeta {
  readonly download?: string | boolean;
  readonly streaming?: string | boolean;
}

interface FilezMetaResponse {
  readonly tracks?: readonly TrackMeta[];
}

interface PlayResponse {
  readonly url?: string;
}

async function fetchTrackPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; fid: string; filename: string; sizeBytes?: number }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />Данная композиция заблокирована, приносим извинения/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`zaycev returned HTTP ${resp.status}`);
  }

  const rawTitle =
    /alt=["']([^"']+)["'][^>]*placeholder=["']\/track\.svg["']/i.exec(resp.text)?.[1] ??
    /ТРЕК\s*<\/span>\s*<h1[^>]*>\s*([^<]+?)\s*</i.exec(resp.text)?.[1];
  const title = rawTitle ? decodeHtmlEntities(rawTitle).trim() : fid;
  const filename = title.toLowerCase().endsWith(".mp3") ? title : `${title}.mp3`;
  const rawSize = /content=["']([^"']+)["'][^>]*itemProp=["']contentSize["']/i.exec(resp.text)?.[1];
  return {
    found: true,
    fid,
    filename,
    sizeBytes: parseHumanSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "zaycev",
    name: "Zaycev.net",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchTrackPage(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchTrackPage(ctx, url);
    if (!info.found) {
      throw new Error("track not found on zaycev");
    }

    const metaResp = await ctx.http.fetch("https://zaycev.net/api/external/track/filezmeta/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json;charset=UTF-8",
        Referer: url,
      },
      body: JSON.stringify({ trackIds: [info.fid], subscription: false }),
    });
    if (isChallenge(metaResp)) {
      throw blockedError();
    }
    if (metaResp.status < 200 || metaResp.status >= 300) {
      throw new Error(`zaycev meta api returned HTTP ${metaResp.status}`);
    }
    const meta = parseJsonObject<FilezMetaResponse>(metaResp.text, "zaycev filezmeta");
    const track = meta.tracks?.[0];
    if (!track) {
      throw new Error("zaycev track metadata missing");
    }

    let downloadUrl: string | undefined;
    if (typeof track.download === "string" && track.download.length > 0) {
      const dlResp = await ctx.http.fetch(
        `https://zaycev.net/api/external/track/download/${encodeURIComponent(track.download)}`,
        { headers: { Referer: url } },
      );
      if (isChallenge(dlResp)) {
        throw blockedError();
      }
      if (dlResp.status < 200 || dlResp.status >= 300) {
        throw new Error(`zaycev download api returned HTTP ${dlResp.status}`);
      }
      const trimmed = dlResp.text.trim();
      if (/^https?:\/\//i.test(trimmed)) {
        downloadUrl = trimmed;
      }
    } else if (typeof track.streaming === "string" && track.streaming.length > 0) {
      const playResp = await ctx.http.fetch(
        `https://zaycev.net/api/external/track/play/${encodeURIComponent(track.streaming)}`,
        { headers: { Referer: url } },
      );
      if (isChallenge(playResp)) {
        throw blockedError();
      }
      if (playResp.status < 200 || playResp.status >= 300) {
        throw new Error(`zaycev play api returned HTTP ${playResp.status}`);
      }
      const playData = parseJsonObject<PlayResponse>(playResp.text, "zaycev play");
      downloadUrl = playData.url?.trim();
    }

    if (!downloadUrl) {
      throw new Error("zaycev download url not found");
    }
    return {
      url: downloadUrl,
      filename: info.filename,
      headers: { Referer: url },
    };
  },
});
