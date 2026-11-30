import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?filetransfer\\.io/data-package/([A-Za-z0-9]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

const OFFLINE_RE =
  />\s*(?:The data package cannot be downloaded anymore|This data package cannot be downloaded anymore)/i;

interface PackagePage {
  readonly html: string;
  readonly finalUrl: string;
  readonly id: string;
}

interface PackageMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

/** `null` means the package page renders the "deleted" state. */
function extractMeta(html: string, id: string): PackageMeta | null {
  const title = /<title>([^<>"]+?)\s+-\s+FileTransfer\.io<\/title>/i.exec(html)?.[1];
  const rawName = title ? decodeHtmlEntities(title).trim() : undefined;
  if (rawName !== undefined && rawName.toLowerCase() === "data package deleted") {
    return null;
  }
  const filename =
    rawName === undefined
      ? id
      : rawName.endsWith(".") || !rawName.includes(".")
        ? `${rawName}.zip`
        : rawName;
  const sizeBytes = /data-bytes="(\d+)"/i.exec(html)?.[1];
  const sizeStr = /Size:\s*<span[^>]*>([^<>"]+)<\/span>/i.exec(html)?.[1];
  return {
    filename,
    sizeBytes: sizeBytes ? Number.parseInt(sizeBytes, 10) : parseHumanSize(sizeStr),
  };
}

async function fetchPackage(
  ctx: HostContext,
  id: string,
): Promise<{ found: false } | { found: true; page: PackagePage }> {
  const pageUrl = `https://filetransfer.io/data-package/${id}`;
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || OFFLINE_RE.test(resp.text)) {
    return { found: false };
  }
  const finalUrl = resp.finalUrl || pageUrl;
  if (!finalUrl.includes(id)) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filetransfer.io returned HTTP ${resp.status}`);
  }
  return { found: true, page: { html: resp.text, finalUrl, id } };
}

export default defineHosterPlugin({
  manifest: {
    id: "filetransfer",
    name: "FileTransfer.io",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const result = await fetchPackage(ctx, match[1]);
    if (!result.found) {
      return { state: "offline" };
    }
    const meta = extractMeta(result.page.html, match[1]);
    if (!meta) {
      return { state: "offline" };
    }
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid filetransfer.io url");
    }
    const result = await fetchPackage(ctx, match[1]);
    if (!result.found) {
      throw new Error("file not found on filetransfer.io");
    }
    const meta = extractMeta(result.page.html, match[1]);
    if (!meta) {
      throw new Error("file not found on filetransfer.io");
    }
    return {
      url: `${result.page.finalUrl.replace(/\/data-package\/.*$/i, "")}/data-package/${match[1]}/download`,
      filename: meta.filename,
      headers: { Referer: result.page.finalUrl },
    };
  },
});
