import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CYBERDROP_API = "https://api.cyberdrop.cr";
const CYBERDROP_REFERER_BASE = "https://cyberdrop.cr";
const FILE_URL_PATTERN =
  "^https?://(?:www\\.)?cyberdrop\\.(?:me|cr|to|cc|ch)/(?:f|e)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const FILE_URL_RE = new RegExp(FILE_URL_PATTERN, "i");

interface FileInfoResponse {
  readonly name?: string;
  readonly size?: number;
  readonly auth_url?: string;
}

interface AuthResponse {
  readonly url?: string;
}

type InfoResult =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly filename?: string;
      readonly sizeBytes?: number;
      readonly authUrl?: string;
    };

function extractFileId(url: string): string | null {
  const match = FILE_URL_RE.exec(url);
  return match ? match[1] : null;
}

async function fetchFileInfo(ctx: HostContext, fileId: string): Promise<InfoResult> {
  const resp = await ctx.http.fetch(`${CYBERDROP_API}/api/file/info/${fileId}`, {
    headers: { Referer: `${CYBERDROP_REFERER_BASE}/f/${fileId}` },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`cyberdrop info returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<FileInfoResponse>(resp.text, "cyberdrop info");
  return {
    found: true,
    filename: typeof data.name === "string" && data.name.length > 0 ? data.name : undefined,
    sizeBytes: typeof data.size === "number" && Number.isFinite(data.size) ? data.size : undefined,
    authUrl:
      typeof data.auth_url === "string" && data.auth_url.length > 0 ? data.auth_url : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "cyberdrop",
    name: "Cyberdrop",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [FILE_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractFileId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid cyberdrop file url");
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid cyberdrop file url");
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      throw new Error("file not found");
    }
    if (!info.authUrl) {
      throw new Error("cyberdrop info missing auth_url");
    }

    const authResp = await ctx.http.fetch(info.authUrl, {
      headers: { Referer: `${CYBERDROP_REFERER_BASE}/f/${fileId}` },
    });
    if (isChallenge(authResp)) {
      throw blockedError();
    }
    if (authResp.status === 404) {
      throw new Error("file not found");
    }
    if (authResp.status < 200 || authResp.status >= 300) {
      throw new Error(`cyberdrop auth returned HTTP ${authResp.status}`);
    }

    const auth = parseJsonObject<AuthResponse>(authResp.text, "cyberdrop auth");
    if (!auth.url || !/^https?:\/\//i.test(auth.url)) {
      throw new Error("cyberdrop auth missing download url");
    }

    return {
      url: auth.url,
      filename: info.filename,
      headers: { Referer: `${CYBERDROP_REFERER_BASE}/` },
    };
  },
});
