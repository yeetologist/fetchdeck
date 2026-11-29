import {
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CYBERFILE_BASE = "https://cyberfile.me";
const FILE_URL_PATTERN =
  "^https?://(?:www\\.)?cyberfile\\.(?:me|su)/([A-Za-z0-9]+)(?:/([^/?#]+))?(?:[?#].*)?$";
const FILE_URL_RE = new RegExp(FILE_URL_PATTERN, "i");

const EXCLUDED_SEGMENTS = new Set([
  "shared",
  "folder",
  "register",
  "login",
  "account",
  "upgrade",
  "faq",
  "terms",
  "error",
  "contact",
  "privacy",
  "report",
  "api",
  "video",
  "plugins",
  "themes",
  "cache",
  "assets",
  "js",
  "search",
  "index",
]);

interface FileDetailsResponse {
  readonly success?: boolean;
  readonly html?: string;
  readonly page_title?: string;
  readonly javascript?: string;
}

interface ParsedFileUrl {
  readonly fileId: string;
  readonly urlFilename?: string;
}

function parseFileUrl(url: string): ParsedFileUrl | null {
  const match = FILE_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const fileId = match[1];
  if (EXCLUDED_SEGMENTS.has(fileId.toLowerCase())) {
    return null;
  }
  let urlFilename: string | undefined;
  if (match[2]) {
    try {
      urlFilename = decodeURIComponent(match[2]).trim() || undefined;
    } catch {
      urlFilename = match[2].trim() || undefined;
    }
  }
  return { fileId, urlFilename };
}

function isOfflineMarkup(finalUrl: string, html: string): boolean {
  if (/\/error\?e=/i.test(finalUrl)) {
    return true;
  }
  return /\b(?:File not found|File has been removed|Oops\s*-\s*Page Not Found)\b/i.test(html);
}

function parseInfoFilename(ctx: HostContext, html: string): string | undefined {
  const headingMatch = /Information about\s+"([^"]+)"/i.exec(html);
  if (headingMatch) {
    const cleaned = decodeHtmlEntities(headingMatch[1]).trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  const metaDesc = ctx.html.select(html, 'meta[name="description"]')[0]?.attrs.content;
  if (metaDesc) {
    const cleaned = metaDesc.replace(/^\s*Information about\s+/i, "").trim();
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return undefined;
}

function parseInfoSize(html: string): number | undefined {
  const match = /Filesize\s*:\s*<\/span>\s*<span[^>]*>\s*([^<]+?)\s*<\/span>/i.exec(html);
  return match ? parseHumanSize(decodeHtmlEntities(match[1])) : undefined;
}

function extractDownloadUrl(html: string, internalId?: string): string | null {
  const openUrlMatch =
    /openUrl\(\s*['"]((?:https?:)?\/\/[^'"]*download_token=[^'"]+)['"]\s*\)/i.exec(html);
  const raw =
    openUrlMatch?.[1] ??
    /<source[^>]+src=['"]((?:https?:)?\/\/[^'"]*download_token=[^'"]+)['"]/i.exec(html)?.[1] ??
    /['"]((?:https?:)?\/\/[^'"]*download_token=[^'"]+)['"]/i.exec(html)?.[1] ??
    (internalId && html.includes(`triggerFileDownload(${internalId}`)
      ? `${CYBERFILE_BASE}/account/direct_download/${internalId}`
      : null);

  if (!raw) {
    return null;
  }
  return resolveRelativeUrl(CYBERFILE_BASE, decodeHtmlEntities(raw));
}

async function fetchPage(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "cyberfile",
    name: "CyberFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [FILE_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseFileUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseFileUrl(url);
    if (!parsed) {
      throw new Error("invalid cyberfile url");
    }

    const resp = await fetchPage(ctx, `${CYBERFILE_BASE}/${parsed.fileId}~i`);
    if (
      resp.status === 404 ||
      !resp.finalUrl.includes("~i") ||
      isOfflineMarkup(resp.finalUrl, resp.text)
    ) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`cyberfile info returned HTTP ${resp.status}`);
    }
    if (/Status\s*:\s*<\/span>\s*<span[^>]*>\s*(?:Deleted|Removed)\s*<\/span>/i.test(resp.text)) {
      return { state: "offline" };
    }

    return {
      state: "online",
      filename: parseInfoFilename(ctx, resp.text) ?? parsed.urlFilename,
      sizeBytes: parseInfoSize(resp.text),
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseFileUrl(url);
    if (!parsed) {
      throw new Error("invalid cyberfile url");
    }

    const pageUrl = `${CYBERFILE_BASE}/${parsed.fileId}`;
    const pageResp = await fetchPage(ctx, pageUrl);
    if (pageResp.status === 404 || isOfflineMarkup(pageResp.finalUrl, pageResp.text)) {
      throw new Error("file not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`cyberfile page returned HTTP ${pageResp.status}`);
    }

    const idMatch = /showFileInformation\(\s*(\d+)\s*\)/.exec(pageResp.text);
    if (!idMatch) {
      const direct = extractDownloadUrl(pageResp.text);
      if (direct) {
        return {
          url: direct,
          filename: parsed.urlFilename,
          headers: { Referer: `${CYBERFILE_BASE}/` },
        };
      }
      throw new Error("cyberfile page missing file id");
    }

    const internalId = idMatch[1];
    const detailsResp = await ctx.http.fetch(`${CYBERFILE_BASE}/account/ajax/file_details`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: pageResp.finalUrl,
      },
      body: `u=${internalId}&p=true`,
    });
    if (isChallenge(detailsResp)) {
      throw blockedError();
    }
    if (detailsResp.status < 200 || detailsResp.status >= 300) {
      throw new Error(`cyberfile file_details returned HTTP ${detailsResp.status}`);
    }

    const data = parseJsonObject<FileDetailsResponse>(detailsResp.text, "cyberfile file_details");
    if (typeof data.html !== "string" || data.html.length === 0) {
      throw new Error("cyberfile file_details missing html");
    }
    if (data.html.includes('id="folderPasswordForm"')) {
      throw new Error("password-protected file is not supported");
    }

    const downloadUrl = extractDownloadUrl(data.html, internalId);
    if (!downloadUrl) {
      throw new Error("cyberfile download link not found");
    }

    const filename =
      (typeof data.page_title === "string" && data.page_title.trim().length > 0
        ? data.page_title.trim()
        : undefined) ??
      ctx.html.select(data.html, ".image-name-title")[0]?.text.trim() ??
      parsed.urlFilename;

    return {
      url: downloadUrl,
      filename,
      headers: { Referer: `${CYBERFILE_BASE}/` },
    };
  },
});
