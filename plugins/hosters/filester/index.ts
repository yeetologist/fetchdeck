import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILESTER_BASE = "https://filester.me";
const FILE_URL_PATTERN =
  "^https?://(?:www\\.)?filester\\.(?:me|si|sh|gg)/d/([A-Za-z0-9]{2,})(?:[/?#].*)?$";
const FILE_URL_RE = new RegExp(FILE_URL_PATTERN, "i");

interface DownloadApiResponse {
  readonly success?: boolean;
  readonly error?: string;
  readonly message?: string;
  readonly server?: string;
  readonly file?: string;
  readonly name?: string;
  readonly token?: string;
}

function extractFileId(url: string): string | null {
  const match = FILE_URL_RE.exec(url);
  return match ? match[1] : null;
}

function isOfflineHtml(html: string): boolean {
  return (
    /<title>\s*Page not found\b/i.test(html) ||
    /\b(?:File not found|This file does not exist)\b/i.test(html)
  );
}

function extractFilename(ctx: HostContext, html: string): string | undefined {
  const jsMatch = /window\.fileName\s*=\s*("((?:\\.|[^"\\])*)")/.exec(html);
  if (jsMatch) {
    try {
      const parsed: unknown = JSON.parse(jsMatch[1]);
      if (typeof parsed === "string" && parsed.trim().length > 0) {
        return parsed.trim();
      }
    } catch {
      const fallback = jsMatch[2].trim();
      if (fallback.length > 0) {
        return fallback;
      }
    }
  }

  const titleEl = ctx.html.select(html, "#fileTitle")[0]?.text.trim();
  if (titleEl) {
    return titleEl;
  }

  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  if (ogTitle && !/^Page not found\b/i.test(ogTitle)) {
    return ogTitle;
  }

  return undefined;
}

function extractSize(html: string): number | undefined {
  const match = /Size\s*<\/span>\s*<span[^>]*>\s*([^<]+?)\s*<\/span>/i.exec(html);
  return match ? parseHumanSize(decodeHtmlEntities(match[1])) : undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "filester",
    name: "Filester",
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
      throw new Error("invalid filester url");
    }

    const resp = await ctx.http.fetch(`${FILESTER_BASE}/d/${fileId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || isOfflineHtml(resp.text)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filester returned HTTP ${resp.status}`);
    }

    return {
      state: "online",
      filename: extractFilename(ctx, resp.text),
      sizeBytes: extractSize(resp.text),
    };
  },

  async resolveDownload(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid filester url");
    }

    const pageUrl = `${FILESTER_BASE}/d/${fileId}`;
    const resp = await ctx.http.fetch(`${FILESTER_BASE}/v2/api/public/download`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Referer: pageUrl,
      },
      body: JSON.stringify({ file_slug: fileId }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("file not found");
    }
    if (resp.status === 429) {
      throw new Error("filester rate limited (HTTP 429)");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`filester download API returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<DownloadApiResponse>(resp.text, "filester download API");
    if (data.success === false) {
      if (data.error === "E2001" || /not found/i.test(data.message ?? "")) {
        throw new Error("file not found");
      }
      throw new Error(data.message || data.error || "filester API error");
    }

    if (
      typeof data.server !== "string" ||
      data.server.length === 0 ||
      typeof data.file !== "string" ||
      data.file.length === 0 ||
      typeof data.token !== "string" ||
      data.token.length === 0
    ) {
      throw new Error("filester download API response missing required fields");
    }

    const server = data.server.replace(/\/+$/, "");
    const filename =
      typeof data.name === "string" && data.name.trim().length > 0 ? data.name.trim() : undefined;
    let downloadUrl = `${server}/v2/${data.file}?token=${encodeURIComponent(data.token)}&download=true`;
    if (filename) {
      downloadUrl += `&n=${encodeURIComponent(filename)}`;
    }

    return {
      url: downloadUrl,
      filename,
      headers: { Referer: pageUrl },
    };
  },
});
