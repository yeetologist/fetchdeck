import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:mat6tube\\.com|noodlemagazine\\.com|exporntoons\\.net)/(?:watch|video)/(-?\\d+_\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PlaylistSource {
  readonly file?: string;
  readonly type?: string;
  readonly label?: string;
}

interface PlaylistResponse {
  readonly sources?: readonly PlaylistSource[];
}

interface ResolvedVideo {
  readonly downloadUrl: string;
  readonly filename: string;
  readonly referer: string;
}

function pickBestMp4(
  sources: readonly PlaylistSource[],
  baseTitle: string,
): { url: string; filename: string } | null {
  let bestUrl: string | null = null;
  let bestHeight = -1;
  let bestLabel = "";

  for (const src of sources) {
    if (src.type !== "mp4" || typeof src.file !== "string" || src.file.length === 0) {
      continue;
    }
    const heightMatch =
      /(\d+)p\.mp4/i.exec(src.file) ?? /(\d+)/.exec(typeof src.label === "string" ? src.label : "");
    const height = heightMatch ? Number.parseInt(heightMatch[1], 10) : 0;
    if (bestUrl === null || height > bestHeight) {
      bestUrl = src.file;
      bestHeight = height;
      bestLabel = height > 0 ? `${height}p` : "";
    }
  }

  if (!bestUrl) {
    return null;
  }
  const suffix = bestLabel ? `_${bestLabel}` : "";
  return {
    url: bestUrl,
    filename: `${baseTitle}${suffix}.mp4`,
  };
}

async function fetchVideo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; video: ResolvedVideo }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid mat6tube url");
  }
  const videoId = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*An error has occurred/i.test(resp.text) ||
    />\s*Sorry, this video has been deleted/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mat6tube returned HTTP ${resp.status}`);
  }

  const rawTitle =
    ctx.html.select(resp.text, "title")[0]?.text.trim() ||
    ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim() ||
    videoId;
  const title = decodeHtmlEntities(rawTitle.replace(/\s*[—-]\s*BIQLE.*$/i, "").trim()) || videoId;

  const step1Match =
    /((?:https?:)?\/\/[^/"']+\/(?:player|playlist|download)\/[A-Za-z0-9_-]+\?m=[a-f0-9]+)/i.exec(
      resp.text,
    );
  if (!step1Match) {
    return { found: false };
  }
  const step1Resolved = resolveRelativeUrl(
    resp.finalUrl || url,
    step1Match[1].replace(/\/(player|playlist|download)\//i, "/player/"),
  );
  if (!step1Resolved) {
    throw new Error("failed to resolve mat6tube player url");
  }

  let playerResp = await ctx.http.fetch(step1Resolved, {
    headers: { Referer: resp.finalUrl || url },
  });
  if (isChallenge(playerResp)) {
    throw blockedError();
  }
  if (playerResp.status === 404) {
    return { found: false };
  }
  if (playerResp.status < 200 || playerResp.status >= 300) {
    throw new Error(`mat6tube player returned HTTP ${playerResp.status}`);
  }

  const step2Match = /(\/playlist\/[^<>"']+)/i.exec(playerResp.text);
  if (step2Match) {
    const step2Url = resolveRelativeUrl(playerResp.finalUrl || step1Resolved, step2Match[1]);
    if (step2Url) {
      playerResp = await ctx.http.fetch(step2Url, {
        headers: { Referer: playerResp.finalUrl || step1Resolved },
      });
      if (isChallenge(playerResp)) {
        throw blockedError();
      }
      if (playerResp.status === 404) {
        return { found: false };
      }
    }
  }

  const trimmed = playerResp.text.trim();
  const jsonText = trimmed.startsWith("{")
    ? trimmed
    : /window\.playlist\s*=\s*(\{[\s\S]*?\});/i.exec(playerResp.text)?.[1];
  if (!jsonText) {
    return { found: false };
  }

  const playlist = parseJsonObject<PlaylistResponse>(jsonText, "mat6tube playlist");
  const sources = Array.isArray(playlist.sources) ? playlist.sources : [];
  const best = pickBestMp4(sources, title);
  if (!best) {
    return { found: false };
  }

  return {
    found: true,
    video: {
      downloadUrl: best.url,
      filename: best.filename,
      referer: resp.finalUrl || url,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "mat6tube",
    name: "Mat6Tube / NoodleMagazine",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.video.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchVideo(ctx, url);
    if (!result.found) {
      throw new Error("video not found on mat6tube");
    }
    return {
      url: result.video.downloadUrl,
      filename: result.video.filename,
      headers: { Referer: result.video.referer },
    };
  },
});
