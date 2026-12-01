import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?uafile\\.com/(?:file|download)/([a-f0-9]{32})/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const UNITS: Record<string, string> = {
  К: "K",
  М: "M",
  Г: "G",
  Т: "T",
  Б: "B",
};

async function fetchInfo(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; id: string; filename?: string; size?: number }> {
  const id = URL_RE.exec(url)?.[1]?.toLowerCase();
  if (!id) {
    return { found: false };
  }
  const resp = await ctx.http.fetch(`https://uafile.com/file/${id}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`uafile returned HTTP ${resp.status}`);
  }
  if (!resp.text.includes(`/download/${id}`)) {
    return { found: false };
  }
  const name = /<h4 class="mb-1">([^<]+)<\/h4>/i.exec(resp.text)?.[1];
  // Sizes are shown with Cyrillic units ("1.73 МБ").
  const rawSize = /<p class="text-muted[^"]*">\s*([0-9.,]+\s*[КМГТ]?Б|[0-9.,]+\s*[KMGT]?B)/i
    .exec(resp.text)?.[1]
    ?.replace(/[КМГТБ]/g, (c) => UNITS[c] ?? c);
  return {
    found: true,
    id,
    filename: name ? decodeHtmlEntities(name).trim() : undefined,
    size: parseHumanSize(rawSize),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "uafile",
    name: "UAFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchInfo(ctx, url);
    return info.found
      ? { state: "online", filename: info.filename, sizeBytes: info.size }
      : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchInfo(ctx, url);
    if (!info.found) {
      throw new Error("file not found on uafile");
    }
    return {
      url: `https://uafile.com/download/${info.id}`,
      filename: info.filename,
      headers: { Referer: `https://uafile.com/file/${info.id}` },
    };
  },
});
