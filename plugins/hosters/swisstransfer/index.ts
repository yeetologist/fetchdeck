import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?swisstransfer\\.com/dl/([a-z0-9\\-]+)/file/([a-z0-9\\-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface SwisstransferFileApi {
  readonly result?: string;
  readonly message?: string;
  readonly data?: {
    readonly url?: string;
  };
}

async function fetchSignedUrl(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; downloadUrl: string; fileId: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const linkUuid = match[1];
  const fileUuid = match[2];
  const apiUrl = `https://www.swisstransfer.com/api/1/links/${encodeURIComponent(linkUuid)}/files/${encodeURIComponent(fileUuid)}`;
  const resp = await ctx.http.fetch(apiUrl, {
    headers: { Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`swisstransfer file API returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<SwisstransferFileApi>(resp.text, "swisstransfer file API");
  if (body.message && /download number exceeded/i.test(body.message)) {
    return { found: false };
  }
  const downloadUrl = body.data?.url;
  if (body.result !== "success" || !downloadUrl) {
    throw new Error(body.message || "swisstransfer download url not found");
  }
  return { found: true, downloadUrl, fileId: fileUuid };
}

export default defineHosterPlugin({
  manifest: {
    id: "swisstransfer",
    name: "SwissTransfer",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const res = await fetchSignedUrl(ctx, url);
    if (!res.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: res.fileId };
  },

  async resolveDownload(ctx, url) {
    const res = await fetchSignedUrl(ctx, url);
    if (!res.found) {
      throw new Error("swisstransfer file not found or expired");
    }
    return { url: res.downloadUrl };
  },
});
