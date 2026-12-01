import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const PATTERN =
  "^https?://(?:(?:www|v3|i)\\.)?(?:redgifs\\.com/(?:watch|ifr|i)/|gifdeliverynetwork\\.com/(?:ifr/)?)([A-Za-z]+)(?:[/?#.-].*)?$";
const RE = new RegExp(PATTERN, "i");
const API = "https://api.redgifs.com/v2";

interface GifResponse {
  readonly gif?: {
    readonly urls?: { readonly hd?: string; readonly sd?: string };
  };
}

async function lookup(
  ctx: HostContext,
  url: string,
): Promise<{ url: string; filename: string } | null> {
  const id = RE.exec(url)?.[1]?.toLowerCase();
  if (!id) {
    throw new Error("invalid redgifs url");
  }
  // shortcut: fetches a fresh temporary token per call, cache it if the API starts rate limiting.
  const auth = await ctx.http.fetch(`${API}/auth/temporary`);
  if (isChallenge(auth)) {
    throw blockedError();
  }
  const token = parseJsonObject<{ token?: string }>(auth.text, "redgifs auth").token;
  if (!token) {
    throw new Error("redgifs auth returned no token");
  }
  const resp = await ctx.http.fetch(`${API}/gifs/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`redgifs api returned HTTP ${resp.status}`);
  }
  const urls = parseJsonObject<GifResponse>(resp.text, "redgifs gif").gif?.urls;
  const media = urls?.hd ?? urls?.sd;
  return media ? { url: media, filename: `${id}.mp4` } : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "redgifs",
    name: "RedGIFs",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [PATTERN],
  },

  canHandle(url: string): boolean {
    return RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await lookup(ctx, url);
    return info ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await lookup(ctx, url);
    if (!info) {
      throw new Error("gif not found");
    }
    return info;
  },
});
