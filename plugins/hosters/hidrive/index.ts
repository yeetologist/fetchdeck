import { decodeHtmlEntities, headerValue, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://my.hidrive.com/api";
const SINGLE_PATTERN =
  "^https?://(?:my\\.hidrive\\.com/lnk/|(?:www\\.)?hidrive\\.strato\\.com/wget/?)([A-Za-z0-9]+)(?:[/?#].*)?$";
const FOLDER_FILE_PATTERN =
  "^https?://my\\.hidrive\\.com/share/([^/?#]+)#file_id=(.+)(?:[/?#].*)?$";
const SINGLE_RE = new RegExp(SINGLE_PATTERN, "i");
const FOLDER_FILE_RE = new RegExp(FOLDER_FILE_PATTERN, "i");

interface SharelinkInfo {
  readonly name?: string;
  readonly size?: number;
  readonly download_code?: string;
}

interface ShareTokenResponse {
  readonly access_token?: string;
}

function parseDispositionFilename(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return star[1].trim().replace(/^"|"$/g, "");
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(header);
  const raw = (plain?.[1] ?? plain?.[2])?.trim();
  return raw ? decodeHtmlEntities(raw) : undefined;
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function fetchSharelinkInfo(
  ctx: HostContext,
  id: string,
  includeDownloadCode: boolean,
): Promise<
  | { readonly found: false }
  | { readonly found: true; readonly passwordProtected: true }
  | {
      readonly found: true;
      readonly passwordProtected: false;
      readonly filename: string;
      readonly sizeBytes?: number;
      readonly downloadCode?: string;
    }
> {
  const fields = includeDownloadCode
    ? "name,type,size,ttl,remaining,mime_type,download_code"
    : "name,type,size,ttl,remaining,mime_type";
  const body = `id=${encodeURIComponent(id)}&fields=${encodeURIComponent(fields)}`;
  const resp = await ctx.http.fetch(`${API_BASE}/sharelink/info`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
    },
    body,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 403 || resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status === 401) {
    return { found: true, passwordProtected: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hidrive API returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<SharelinkInfo>(resp.text, "hidrive sharelink info");
  const filename = data.name ? safeDecode(data.name).trim() : id;
  const sizeBytes =
    typeof data.size === "number" && Number.isFinite(data.size) && data.size >= 0
      ? data.size
      : undefined;
  return {
    found: true,
    passwordProtected: false,
    filename: filename || id,
    sizeBytes,
    downloadCode: data.download_code?.trim() || undefined,
  };
}

async function fetchFolderToken(ctx: HostContext, shareId: string): Promise<string | null> {
  const resp = await ctx.http.fetch(`${API_BASE}/share/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: `id=${encodeURIComponent(shareId)}`,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status === 403) {
    throw new Error("hidrive share is password protected or forbidden");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`hidrive token API returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<ShareTokenResponse>(resp.text, "hidrive share token");
  const token = data.access_token?.trim();
  if (!token) {
    throw new Error("hidrive access token missing");
  }
  return token;
}

export default defineHosterPlugin({
  manifest: {
    id: "hidrive",
    name: "STRATO HiDrive",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [SINGLE_PATTERN, FOLDER_FILE_PATTERN],
  },

  canHandle(url: string): boolean {
    return SINGLE_RE.test(url) || FOLDER_FILE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const single = SINGLE_RE.exec(url);
    if (single) {
      const info = await fetchSharelinkInfo(ctx, single[1], false);
      if (!info.found) {
        return { state: "offline" };
      }
      if (info.passwordProtected) {
        return { state: "online", filename: single[1] };
      }
      return {
        state: "online",
        filename: info.filename,
        sizeBytes: info.sizeBytes,
      };
    }

    const folderFile = FOLDER_FILE_RE.exec(url);
    if (folderFile) {
      const shareId = folderFile[1];
      const fileId = folderFile[2];
      const token = await fetchFolderToken(ctx, shareId);
      if (!token) {
        return { state: "offline" };
      }
      const dlUrl = `${API_BASE}/file?attachment=true&pid=${encodeURIComponent(fileId)}&access_token=${encodeURIComponent(token)}`;
      const head = await ctx.http.fetch(dlUrl, { method: "HEAD" });
      if (isChallenge(head)) {
        throw blockedError();
      }
      if (head.status === 404 || head.status === 410) {
        return { state: "offline" };
      }
      if (head.status < 200 || head.status >= 300) {
        throw new Error(`hidrive file probe returned HTTP ${head.status}`);
      }
      const filename =
        parseDispositionFilename(headerValue(head.headers, "content-disposition")) ?? fileId;
      const lenRaw = headerValue(head.headers, "content-length");
      const parsedLen = lenRaw ? Number.parseInt(lenRaw, 10) : Number.NaN;
      return {
        state: "online",
        filename,
        sizeBytes: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : undefined,
      };
    }

    return { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const single = SINGLE_RE.exec(url);
    if (single) {
      const id = single[1];
      const info = await fetchSharelinkInfo(ctx, id, true);
      if (!info.found) {
        throw new Error("file not found on hidrive");
      }
      if (info.passwordProtected) {
        throw new Error("hidrive sharelink is password protected");
      }
      const dlUrl = info.downloadCode
        ? `${API_BASE}/sharelink/download?id=${encodeURIComponent(id)}&download_code=${encodeURIComponent(info.downloadCode)}`
        : `${API_BASE}/sharelink/download?id=${encodeURIComponent(id)}`;
      return {
        url: dlUrl,
        filename: info.filename,
      };
    }

    const folderFile = FOLDER_FILE_RE.exec(url);
    if (folderFile) {
      const shareId = folderFile[1];
      const fileId = folderFile[2];
      const token = await fetchFolderToken(ctx, shareId);
      if (!token) {
        throw new Error("hidrive share not found");
      }
      return {
        url: `${API_BASE}/file?attachment=true&pid=${encodeURIComponent(fileId)}&access_token=${encodeURIComponent(token)}`,
      };
    }

    throw new Error("invalid hidrive url");
  },
});
