import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const NORMAL_PATTERN =
  "^https?://(?:www\\.)?giphy\\.com/gifs/(?:[A-Za-z0-9-]+-)?([A-Za-z0-9]+)(?:[/?#].*)?$";
const DIRECT_PATTERN = "^https?://media\\d*\\.giphy\\.com/media/([A-Za-z0-9]+)(?:[/?#].*)?$";
const NORMAL_RE = new RegExp(NORMAL_PATTERN, "i");
const DIRECT_RE = new RegExp(DIRECT_PATTERN, "i");

interface GiphyOembed {
  readonly url?: string;
  readonly title?: string;
}

function extractGifId(url: string): string | null {
  const direct = DIRECT_RE.exec(url);
  if (direct) {
    return direct[1];
  }
  const normal = NORMAL_RE.exec(url);
  return normal ? normal[1] : null;
}

function cleanTitle(raw: string | undefined, fallbackId: string): string {
  const trimmed = (raw ?? "").replace(/\s*-\s*Find\s*&\s*Share\s*on\s*GIPHY$/i, "").trim();
  const base = trimmed.length > 0 ? trimmed : fallbackId;
  return base.toLowerCase().endsWith(".gif") ? base : `${base}.gif`;
}

async function fetchOembed(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; downloadUrl: string; filename: string }> {
  const gifId = extractGifId(url);
  if (!gifId) {
    throw new Error("invalid giphy url");
  }
  const canonical = DIRECT_RE.test(url) ? `https://giphy.com/gifs/${gifId}` : url;
  const resp = await ctx.http.fetch(
    `https://giphy.com/services/oembed?url=${encodeURIComponent(canonical)}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`giphy oembed returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<GiphyOembed>(resp.text, "giphy oembed");
  if (typeof data.url !== "string" || data.url.length === 0) {
    return { found: false };
  }
  return {
    found: true,
    downloadUrl: data.url,
    filename: cleanTitle(data.title, gifId),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "giphy",
    name: "Giphy",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [NORMAL_PATTERN, DIRECT_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractGifId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const info = await fetchOembed(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchOembed(ctx, url);
    if (!info.found) {
      throw new Error("gif not found");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
