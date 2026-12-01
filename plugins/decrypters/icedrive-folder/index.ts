import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  type DecrypterResult,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?icedrive\\.net/(?:0|s)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_FOLDER_DEPTH = 20;

interface IcedriveFolderItem {
  id?: string | number;
  filename?: string;
  filesize?: number | string;
  isFolder?: boolean | number;
}

interface IcedriveCollectionResponse {
  error?: boolean;
  message?: string;
  results?: number;
  data?: IcedriveFolderItem[];
}

function parseItemSize(raw: number | string | undefined): number | undefined {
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

async function fetchFolderItems(
  ctx: HostContext,
  folderId: string,
  referer: string,
  links: DecryptedLink[],
  visited: Set<string>,
  depth = 0,
): Promise<void> {
  if (depth >= MAX_FOLDER_DEPTH || visited.has(folderId)) {
    return;
  }
  visited.add(folderId);

  const apiUrl = `https://icedrive.net/API/Internal/V1/?request=collection&type=public&folderId=${encodeURIComponent(folderId)}&sess=1`;
  const resp = await ctx.http.fetch(apiUrl, {
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Referer: referer,
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("icedrive folder not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`icedrive folder API returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<IcedriveCollectionResponse>(resp.text, "icedrive folder API");
  if (data.error || !Array.isArray(data.data)) {
    throw new Error(data.message ?? "icedrive folder error");
  }

  for (const item of data.data) {
    if (item.id === undefined || item.id === null) {
      continue;
    }
    const itemId = String(item.id).trim();
    if (!itemId) {
      continue;
    }
    const isFolder = item.isFolder === true || item.isFolder === 1;
    if (isFolder) {
      await fetchFolderItems(ctx, itemId, referer, links, visited, depth + 1);
      continue;
    }
    links.push({
      url: `https://icedrive.net/file/${itemId}`,
      fileName: item.filename?.trim() || undefined,
      fileSize: parseItemSize(item.filesize),
    });
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "icedrive-folder",
    name: "Icedrive Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url): Promise<DecrypterResult> {
    if (!URL_RE.test(url)) {
      throw new Error("invalid icedrive folder url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || />\s*File Not Found\s*</i.test(resp.text)) {
      throw new Error("icedrive link not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`icedrive returned HTTP ${resp.status}`);
    }

    const previewMatch = /previewItem\(\s*['"](\d+)['"]\s*\)/i.exec(resp.text);
    if (previewMatch) {
      const nameMatch =
        />\s*Filename\s*<\/p>\s*<p[^>]*class=["'][^"']*value[^"']*["'][^>]*>([^<]+)</i.exec(
          resp.text,
        );
      const sizeMatch =
        />\s*Size\s*<\/p>\s*<p[^>]*class=["'][^"']*value[^"']*["'][^>]*>([^<]+)</i.exec(resp.text);
      return {
        links: [
          {
            url: `https://icedrive.net/file/${previewMatch[1]}`,
            fileName: nameMatch ? decodeHtmlEntities(nameMatch[1]).trim() : undefined,
            fileSize: sizeMatch
              ? parseHumanSize(decodeHtmlEntities(sizeMatch[1]).trim())
              : undefined,
          },
        ],
      };
    }

    const folderMatch = /downloadFolderZip\(\s*['"]?([A-Za-z0-9_=-]+)['"]?\s*\)/i.exec(resp.text);
    if (!folderMatch) {
      throw new Error("icedrive folder identifier not found");
    }

    const titleMatch = /<h[123][^>]*>([^<]+)<\/h[123]>/i.exec(resp.text);
    const packageName = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : undefined;

    const links: DecryptedLink[] = [];
    const visited = new Set<string>();
    await fetchFolderItems(ctx, folderMatch[1], resp.finalUrl || url, links, visited);

    if (links.length === 0) {
      throw new Error("icedrive folder contains no files");
    }
    return { packageName, links };
  },
});
