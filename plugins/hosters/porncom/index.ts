import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?porn\\.com/(?:videos/[a-z0-9\\-]*?-|videos/embed/)(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface StreamEntry {
  readonly name?: string;
  readonly url?: string;
}

function extractBestStream(html: string): string | null {
  const streamsMatch = /"streams"\s*:\s*(\[[\s\S]*?\])/i.exec(html);
  if (streamsMatch) {
    try {
      const list = JSON.parse(streamsMatch[1]) as unknown;
      if (Array.isArray(list)) {
        let bestUrl: string | null = null;
        let bestQual = -1;
        for (const item of list) {
          if (!item || typeof item !== "object") {
            continue;
          }
          const entry = item as StreamEntry;
          if (!entry.url) {
            continue;
          }
          const qMatch = /(\d+)/.exec(entry.name ?? "");
          const qual = qMatch ? Number.parseInt(qMatch[1], 10) : 0;
          if (bestUrl === null || qual > bestQual) {
            bestUrl = entry.url.replace(/\\/g, "");
            bestQual = qual;
          }
        }
        if (bestUrl) {
          return bestUrl;
        }
      }
    } catch {
      // Fall back to regex quality search.
    }
  }

  for (const label of ["1080p", "720p", "480p", "360p", "240p"]) {
    const re = new RegExp(`${label}",\\s*url:\\s*"(https?:[^"]+)"`, "i");
    const m = re.exec(html);
    if (m) {
      return m[1].replace(/\\/g, "");
    }
  }
  return null;
}

async function fetchPornCom(
  ctx: HostContext,
  url: string,
  videoId: string,
): Promise<{ found: false } | { found: true; videoUrl: string; filename: string }> {
  const pageUrl = url.replace(/\/embed\//i, "/");
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    /id=["']error["']><h2>404|No such video|<title>PORN\.COM<\/title>/i.test(resp.text) ||
    (resp.finalUrl && !resp.finalUrl.includes(videoId))
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`porn.com returned HTTP ${resp.status}`);
  }

  let videoUrl = extractBestStream(resp.text);
  if (!videoUrl) {
    const embedResp = await ctx.http.fetch(`https://www.porn.com/videos/embed/${videoId}`);
    if (isChallenge(embedResp)) {
      throw blockedError();
    }
    if (embedResp.status >= 200 && embedResp.status < 300) {
      videoUrl = extractBestStream(embedResp.text);
    }
  }
  if (!videoUrl) {
    if (/>\s*Sorry, this video is only available to members/i.test(resp.text)) {
      throw new Error("porn.com video requires account");
    }
    return { found: false };
  }

  const h1 = ctx.html.select(resp.text, "h1")[0]?.text.trim();
  const titleEl = ctx.html.select(resp.text, "title")[0]?.text.trim();
  const rawTitle = h1 || titleEl?.replace(/\s*-\s*PORN\.COM.*$/i, "").trim() || videoId;
  return {
    found: true,
    videoUrl: decodeHtmlEntities(videoUrl),
    filename: `${decodeHtmlEntities(rawTitle).trim() || videoId}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "porncom",
    name: "Porn.com",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const result = await fetchPornCom(ctx, url, match[1]);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid porn.com url");
    }
    const result = await fetchPornCom(ctx, url, match[1]);
    if (!result.found) {
      throw new Error("video not found on porn.com");
    }
    return {
      url: result.videoUrl,
      filename: result.filename,
    };
  },
});
