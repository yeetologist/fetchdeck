import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  type HttpResponse,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?anonym\\.ninja/download/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://anonym.ninja";
const NAME_RE = /\/images\/icons\/[a-z0-9]+\.png"\s+alt="([^"]+)"/i;
const SIZE_RE = /Download File \((\d+[^)]*)\)/i;

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string): PageMeta {
  const name = NAME_RE.exec(html)?.[1];
  return {
    filename: name ? decodeHtmlEntities(name).trim() : undefined,
    sizeBytes: parseHumanSize(SIZE_RE.exec(html)?.[1]),
  };
}

function pageMissing(resp: HttpResponse): boolean {
  return resp.status === 404 || resp.status === 410 || resp.status === 500;
}

async function loadPage(ctx: HostContext, url: string): Promise<HttpResponse> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "anonymninja",
    name: "anonym.ninja",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    if (!URL_RE.test(url)) {
      return { state: "offline" };
    }
    const resp = await loadPage(ctx, url);
    if (pageMissing(resp)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`anonym.ninja returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid anonym.ninja url");
    }
    const resp = await loadPage(ctx, url);
    if (pageMissing(resp)) {
      throw new Error("file not found on anonym.ninja");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`anonym.ninja returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text);
    return {
      url: `${BASE}/download/file/request/${fid}`,
      filename: meta.filename,
      headers: { Referer: resp.finalUrl || url },
    };
  },
});
