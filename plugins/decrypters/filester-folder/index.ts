import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILESTER_BASE = "https://filester.me";
const FOLDER_URL_PATTERN =
  "^https?://(?:www\\.)?filester\\.(?:me|si|sh|gg)/f/([A-Za-z0-9]{4,})(?:[/?#].*)?$";
const FOLDER_URL_RE = new RegExp(FOLDER_URL_PATTERN, "i");
const MAX_PAGES_PER_FOLDER = 100;
const MAX_SUBFOLDERS = 50;

function extractFolderId(url: string): string | null {
  const match = FOLDER_URL_RE.exec(url);
  return match ? match[1] : null;
}

function isPasswordProtected(html: string): boolean {
  return (
    />\s*(?:Access\s*Folder|Folder\s*password)\s*</i.test(html) ||
    /This folder is password protected/i.test(html)
  );
}

function extractFolderTitle(ctx: HostContext, html: string): string | undefined {
  const folderTitle = ctx.html.select(html, "h1.folder-title")[0]?.text.trim();
  if (folderTitle) {
    return folderTitle;
  }
  const mainHeading = ctx.html.select(html, "main h1")[0]?.text.trim();
  if (mainHeading) {
    return mainHeading;
  }
  const ogTitle = ctx.html.select(html, 'meta[property="og:title"]')[0]?.attrs.content?.trim();
  if (ogTitle && !/^Page not found\b/i.test(ogTitle)) {
    return ogTitle;
  }
  return undefined;
}

function extractFileIdFromItem(onclick: string | undefined, innerHtml: string): string | null {
  if (onclick) {
    const match = /\/d\/([A-Za-z0-9]{2,})/.exec(onclick);
    if (match) {
      return match[1];
    }
  }
  const btnMatch = /downloadFile\(\s*['"]([A-Za-z0-9]{2,})['"]\s*\)/.exec(innerHtml);
  return btnMatch ? btnMatch[1] : null;
}

function hasNextPage(html: string, expectedNext: number): boolean {
  const re = new RegExp(`href=["'][^"']*\\?page=${expectedNext}(?:&|["'])`, "i");
  return re.test(html);
}

export default defineDecrypterPlugin({
  manifest: {
    id: "filester-folder",
    name: "Filester Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [FOLDER_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractFolderId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const rootFolderId = extractFolderId(url);
    if (!rootFolderId) {
      throw new Error("invalid filester folder url");
    }

    let packageName: string | undefined;
    const queue: string[] = [rootFolderId];
    const visitedFolders = new Set<string>();
    const seenFiles = new Set<string>();
    const links: DecryptedLink[] = [];

    while (queue.length > 0 && visitedFolders.size < MAX_SUBFOLDERS) {
      const folderId = queue.shift();
      if (!folderId || visitedFolders.has(folderId)) {
        continue;
      }
      visitedFolders.add(folderId);

      for (let page = 1; page <= MAX_PAGES_PER_FOLDER; page += 1) {
        const pageUrl =
          page === 1
            ? `${FILESTER_BASE}/f/${folderId}`
            : `${FILESTER_BASE}/f/${folderId}?page=${page}`;
        const resp = await ctx.http.fetch(pageUrl);
        if (isChallenge(resp)) {
          throw blockedError();
        }
        if (resp.status === 404) {
          if (folderId === rootFolderId && page === 1) {
            throw new Error("folder not found");
          }
          break;
        }
        if (resp.status < 200 || resp.status >= 300) {
          throw new Error(`filester folder returned HTTP ${resp.status}`);
        }
        if (isPasswordProtected(resp.text)) {
          throw new Error("password-protected folder is not supported");
        }

        if (folderId === rootFolderId && !packageName) {
          packageName = extractFolderTitle(ctx, resp.text);
        }

        let addedOnPage = 0;
        for (const item of ctx.html.select(resp.text, ".file-item")) {
          const fileId = extractFileIdFromItem(item.attrs.onclick, item.html);
          if (!fileId || seenFiles.has(fileId)) {
            continue;
          }
          seenFiles.add(fileId);
          addedOnPage += 1;

          const filename =
            item.attrs["data-name"]?.trim() ||
            ctx.html.select(item.html, ".file-name")[0]?.text.trim() ||
            undefined;
          const sizeRaw = item.attrs["data-size"]?.trim();
          const sizeBytes =
            sizeRaw && /^\d+$/.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : undefined;

          links.push({
            url: `${FILESTER_BASE}/d/${fileId}`,
            filename,
            sizeBytes,
          });
        }

        for (const sub of ctx.html.select(resp.text, "a.subfolder-item[href]")) {
          const href = sub.attrs.href?.trim();
          const subMatch = href ? /\/f\/([A-Za-z0-9]{4,})/i.exec(href) : null;
          if (subMatch && !visitedFolders.has(subMatch[1])) {
            queue.push(subMatch[1]);
          }
        }

        if (addedOnPage === 0 || !hasNextPage(resp.text, page + 1)) {
          break;
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in folder");
    }

    return {
      packageName: packageName ?? rootFolderId,
      links,
    };
  },
});
