import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SHORT_PATTERN = "^https?://(?:www\\.)?jmp\\.sh/([A-Za-z0-9]+)(?:[/?#].*)?$";
const FOLDER_PATTERN =
  "^https?://(?:www\\.)?jumpshare\\.com/(?:b/([A-Za-z0-9]+)|folder/([A-Za-z0-9]+)(?:/([A-Za-z0-9]+))?)(?:[/?#].*)?$";
const SHORT_RE = new RegExp(SHORT_PATTERN, "i");
const FOLDER_RE = new RegExp(FOLDER_PATTERN, "i");
const SHORT_RESERVED_RE = /^https?:\/\/(?:www\.)?jmp\.sh\/v(?:$|[/?#])/i;

const MAX_PAGES = 100;
const MAX_FOLDERS = 50;
const ITEMS_PER_PAGE = 100;

interface PageJsonResponse {
  readonly status?: number;
  readonly items?: string;
}

function parseFolderIds(url: string): { rootBucketId: string; folderPath: string } | null {
  const match = FOLDER_RE.exec(url);
  if (!match) {
    return null;
  }
  if (match[1]) {
    return { rootBucketId: match[1], folderPath: match[1] };
  }
  const rootBucketId = match[2];
  const sub = match[3];
  return {
    rootBucketId,
    folderPath: sub ? `${rootBucketId}/${sub}` : rootBucketId,
  };
}

function collectPageItems(
  ctx: HostContext,
  html: string,
  rootBucketId: string,
  folderPath: string,
  seen: Set<string>,
  links: DecryptedLink[],
  subfolders: string[],
): number {
  let added = 0;
  for (const li of ctx.html.select(html, "li.file, li.bucket-li")) {
    const itemId = li.attrs["data-id"]?.trim();
    if (!itemId || seen.has(itemId)) {
      continue;
    }
    seen.add(itemId);
    added++;
    const itemType = (li.attrs["data-type"] ?? "").toLowerCase();
    if (itemType === "folder" || itemType === "bucket") {
      subfolders.push(`https://jumpshare.com/folder/${rootBucketId}/${itemId}`);
      continue;
    }
    const rawName = li.attrs["data-gridname"]?.trim();
    const rawSize = li.attrs["data-size"] ? Number.parseInt(li.attrs["data-size"], 10) : undefined;
    links.push({
      url: `https://jumpshare.com/share/${itemId}?b=${folderPath}`,
      filename: rawName ? decodeHtmlEntities(rawName) : undefined,
      sizeBytes:
        rawSize !== undefined && Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined,
    });
  }
  return added;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "jumpshare-folder",
    name: "Jumpshare Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [SHORT_PATTERN, FOLDER_PATTERN],
  },

  canHandle(url: string): boolean {
    if (SHORT_RESERVED_RE.test(url)) {
      return false;
    }
    return SHORT_RE.test(url) || FOLDER_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const normalized = url.replace(/^http:\/\//i, "https://");
    if (SHORT_RE.test(normalized)) {
      const resp = await ctx.http.fetch(normalized);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("jumpshare short link not found");
      }
      const target = resp.finalUrl || resp.headers.location;
      if (!target || target === normalized) {
        throw new Error("jumpshare short link target not found");
      }
      if (!FOLDER_RE.test(target)) {
        return [target];
      }
      return this.decryptLinks(ctx, target);
    }

    const queue = [normalized];
    const visitedFolders = new Set<string>();
    const seenItems = new Set<string>();
    const links: DecryptedLink[] = [];
    let packageName: string | undefined;

    while (queue.length > 0 && visitedFolders.size < MAX_FOLDERS) {
      const folderUrl = queue.shift();
      if (!folderUrl || visitedFolders.has(folderUrl)) {
        continue;
      }
      visitedFolders.add(folderUrl);

      const resp = await ctx.http.fetch(folderUrl);
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (
        resp.status === 404 ||
        resp.status === 410 ||
        /Folder Not Found|The folder you are looking for does not exist/i.test(resp.text)
      ) {
        if (visitedFolders.size === 1) {
          throw new Error("jumpshare folder not found");
        }
        continue;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`jumpshare returned HTTP ${resp.status}`);
      }
      if (/id=["']folder-unlock-form["']/i.test(resp.text)) {
        throw new Error("jumpshare folder is password protected");
      }

      const ids = parseFolderIds(resp.finalUrl || folderUrl) ?? parseFolderIds(folderUrl);
      if (!ids) {
        continue;
      }
      if (!packageName) {
        const ogTitle = /property=["']og:title["']\s+content=["']([^"']+)["']/i.exec(
          resp.text,
        )?.[1];
        const gridTitle = /id=["']bucket_name_header["'][^>]*data-gridname=["']([^"']+)["']/i.exec(
          resp.text,
        )?.[1];
        const rawTitle = ogTitle ?? gridTitle;
        packageName = rawTitle ? decodeHtmlEntities(rawTitle).trim() : ids.rootBucketId;
      }

      let pageHtml = resp.text;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const newCount = collectPageItems(
          ctx,
          pageHtml,
          ids.rootBucketId,
          ids.folderPath,
          seenItems,
          links,
          queue,
        );
        if (newCount === 0 || newCount < ITEMS_PER_PAGE) {
          break;
        }
        const nextUrl = `${folderUrl}?page=${page + 1}`;
        const nextResp = await ctx.http.fetch(nextUrl, {
          headers: {
            Accept: "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
          },
        });
        if (isChallenge(nextResp)) {
          throw blockedError();
        }
        if (nextResp.status < 200 || nextResp.status >= 300) {
          break;
        }
        const pageJson = parseJsonObject<PageJsonResponse>(nextResp.text, "jumpshare page");
        if (pageJson.status !== 1 || !pageJson.items) {
          break;
        }
        pageHtml = pageJson.items;
      }
    }

    if (links.length === 0) {
      throw new Error("jumpshare folder has no downloadable files");
    }
    return {
      packageName,
      links,
    };
  },
});
