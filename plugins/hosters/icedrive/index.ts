import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type CheckResult,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?icedrive\\.net/(?:file/(\\d+)|0/([A-Za-z0-9]+))(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface IcedriveUrlEntry {
  url?: string;
  filename?: string;
  filesize?: number | string;
}

interface IcedriveDownloadMultiResponse {
  error?: boolean;
  message?: string;
  urls?: IcedriveUrlEntry[];
}

function parseUrl(
  url: string,
): { kind: "file"; id: string } | { kind: "legacy"; id: string } | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  if (match[1]) {
    return { kind: "file", id: match[1] };
  }
  if (match[2]) {
    return { kind: "legacy", id: match[2] };
  }
  return null;
}

function parseEntrySize(raw: number | string | undefined): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string") {
    if (/^\d+$/.test(raw.trim())) {
      const parsed = Number.parseInt(raw.trim(), 10);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    return parseHumanSize(raw);
  }
  return undefined;
}

async function resolveNumericFileId(
  ctx: HostContext,
  url: string,
): Promise<{
  fileId: string | null;
  offline: boolean;
  fileName?: string;
  fileSize?: number;
}> {
  const parsed = parseUrl(url);
  if (!parsed) {
    throw new Error("invalid icedrive url");
  }
  if (parsed.kind === "file") {
    return { fileId: parsed.id, offline: false };
  }

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || />\s*File Not Found\s*</i.test(resp.text)) {
    return { fileId: null, offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`icedrive returned HTTP ${resp.status}`);
  }

  const nameMatch =
    />\s*Filename\s*<\/p>\s*<p[^>]*class=["'][^"']*value[^"']*["'][^>]*>([^<]+)</i.exec(resp.text);
  const sizeMatch = />\s*Size\s*<\/p>\s*<p[^>]*class=["'][^"']*value[^"']*["'][^>]*>([^<]+)</i.exec(
    resp.text,
  );
  const fileName = nameMatch ? decodeHtmlEntities(nameMatch[1]).trim() : undefined;
  const fileSize = sizeMatch ? parseHumanSize(decodeHtmlEntities(sizeMatch[1]).trim()) : undefined;
  const previewMatch = /previewItem\(\s*['"](\d+)['"]\s*\)/i.exec(resp.text);
  return {
    fileId: previewMatch ? previewMatch[1] : null,
    offline: !previewMatch && !fileName,
    fileName,
    fileSize,
  };
}

async function fetchDownloadEntry(
  ctx: HostContext,
  fileId: string,
): Promise<{ offline: boolean; entry?: IcedriveUrlEntry; message?: string }> {
  const apiUrl = `https://apis.icedrive.net/v3/webapp/download-multi&items=file-${fileId}&public=1`;
  const resp = await ctx.http.fetch(apiUrl, {
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Referer: "https://icedrive.net/",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`icedrive API returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<IcedriveDownloadMultiResponse>(resp.text, "icedrive API");
  const entry = Array.isArray(data.urls) ? data.urls[0] : undefined;
  if (data.error || !entry?.url) {
    const msg = data.message ?? "No files found";
    if (/no files found|not found|deleted/i.test(msg)) {
      return { offline: true, message: msg };
    }
    return { offline: false, message: msg };
  }
  return { offline: false, entry };
}

export default defineHosterPlugin({
  manifest: {
    id: "icedrive",
    name: "Icedrive",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url): Promise<CheckResult> {
    const legacy = await resolveNumericFileId(ctx, url);
    if (legacy.offline) {
      return { state: "offline" };
    }
    if (!legacy.fileId) {
      return {
        state: "online",
        filename: legacy.fileName,
        sizeBytes: legacy.fileSize,
      };
    }

    const res = await fetchDownloadEntry(ctx, legacy.fileId);
    if (res.offline) {
      return { state: "offline" };
    }
    if (!res.entry) {
      return {
        state: "online",
        filename: legacy.fileName,
        sizeBytes: legacy.fileSize,
      };
    }
    return {
      state: "online",
      filename: res.entry.filename?.trim() || legacy.fileName,
      sizeBytes: parseEntrySize(res.entry.filesize) ?? legacy.fileSize,
    };
  },

  async resolveDownload(ctx, url) {
    const legacy = await resolveNumericFileId(ctx, url);
    if (legacy.offline || !legacy.fileId) {
      throw new Error("file not found on icedrive");
    }

    const res = await fetchDownloadEntry(ctx, legacy.fileId);
    if (res.offline) {
      throw new Error("file not found on icedrive");
    }
    if (!res.entry?.url) {
      throw new Error(res.message ?? "icedrive did not return a download url");
    }
    return {
      url: res.entry.url,
      filename: res.entry.filename?.trim() || legacy.fileName,
      sizeBytes: parseEntrySize(res.entry.filesize) ?? legacy.fileSize,
    };
  },
});
