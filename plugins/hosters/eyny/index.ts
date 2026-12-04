import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?eyny\\.com/watch\\?v=([A-Za-z0-9_-]+)(?:&.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

async function fetchEyny(
  ctx: HostContext,
  url: string,
  videoId: string,
): Promise<{ found: false } | { found: true; videoUrl: string; filename: string }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />\s*找不到影片<|class=["']alert_error["']/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`eyny returned HTTP ${resp.status}`);
  }

  const src =
    ctx.html.select(resp.text, "source[src]")[0]?.attrs.src ??
    /<source[^>]+src\s*=\s*['"]([^'"]+)['"]/i.exec(resp.text)?.[1];
  if (!src) {
    return { found: false };
  }

  const titleMatch =
    /<title>(.*?)(?:\s*-\s*Free Videos & Sex Movies - XXX Tube - EYNY)?\s*<\/title>/i.exec(
      resp.text,
    );
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : "";
  const filename = title ? `${title}.mp4` : `${videoId}.mp4`;

  return {
    found: true,
    videoUrl: decodeHtmlEntities(src).trim(),
    filename,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "eyny",
    name: "EYNY Video",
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
    const result = await fetchEyny(ctx, url, match[1]);
    if (!result.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: result.filename };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid eyny url");
    }
    const result = await fetchEyny(ctx, url, match[1]);
    if (!result.found) {
      throw new Error("video not found on eyny");
    }
    return {
      url: result.videoUrl,
      filename: result.filename,
    };
  },
});
