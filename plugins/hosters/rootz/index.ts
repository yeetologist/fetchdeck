import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?rootz\\.so/d/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://www.rootz.so";
const PAGE_TOKEN_RE = /pageToken\\*"\s*:\s*\\*"([^"\\]+)/i;

interface ShortInfo {
  readonly data?: {
    readonly fileId?: string;
    readonly fileName?: string;
    readonly size?: number | string;
    readonly status?: string;
  };
}

type FileInfo =
  | { readonly found: false }
  | { readonly found: true; name: string; sizeBytes?: number; downloadUrl: string };

async function loadFileInfo(ctx: HostContext, fid: string): Promise<FileInfo> {
  const page = await ctx.http.fetch(`${BASE}/d/${fid}`);
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404 || page.status === 410) {
    return { found: false };
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`rootz page returned HTTP ${page.status}`);
  }
  const token = PAGE_TOKEN_RE.exec(page.text)?.[1];
  if (!token) {
    throw new Error("rootz page token not found");
  }

  const resp = await ctx.http.fetch(`${BASE}/api/files/download-by-short/${fid}`, {
    headers: { Accept: "application/json", "X-Page-Token": token },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rootz api returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<ShortInfo>(resp.text, "rootz file info").data;
  if (!data?.fileId || data.status?.toLowerCase() === "deleted") {
    return { found: false };
  }
  const rawSize = data.size;
  const sizeBytes =
    typeof rawSize === "number"
      ? rawSize
      : typeof rawSize === "string" && /^\d+$/.test(rawSize)
        ? Number.parseInt(rawSize, 10)
        : undefined;
  return {
    found: true,
    name: data.fileName?.trim() || fid,
    sizeBytes,
    downloadUrl: `${BASE}/api/files/proxy-download/${data.fileId}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "rootz",
    name: "Rootz",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const info = await loadFileInfo(ctx, fid);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid rootz url");
    }
    const info = await loadFileInfo(ctx, fid);
    if (!info.found) {
      throw new Error("file not found on rootz");
    }
    return { url: info.downloadUrl, filename: info.name };
  },
});
