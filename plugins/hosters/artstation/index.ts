import { headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ASSET_RE = /^https?:\/\/(?:[a-z0-9-]+\.)?artstation\.com\/p\/assets\//i;

function assetName(url: string): string {
  const path = url.split(/[?#]/)[0].replace(/\/+$/, "");
  const segment = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

async function probe(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url, {
    method: "HEAD",
    headers: { "Accept-Encoding": "identity" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { missing: true, sizeBytes: undefined };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`artstation asset returned HTTP ${resp.status}`);
  }
  const raw = headerValue(resp.headers, "content-length");
  const size = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return { missing: false, sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined };
}

export default defineHosterPlugin({
  manifest: {
    id: "artstation",
    name: "ArtStation (direct asset)",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:[a-z0-9-]+\\.)?artstation\\.com/p/assets/"],
  },

  canHandle(url: string): boolean {
    return ASSET_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await probe(ctx, url);
    if (info.missing) {
      return { state: "offline" };
    }
    return { state: "online", filename: assetName(url), sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const info = await probe(ctx, url);
    if (info.missing) {
      throw new Error("artstation asset not found");
    }
    return { url, filename: assetName(url) };
  },
});
