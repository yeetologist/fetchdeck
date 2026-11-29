import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const CYBERFILE_BASE = "https://cyberfile.me";
const FOLDER_URL_PATTERN =
  "^https?://(?:www\\.)?cyberfile\\.(?:me|su)/(shared|folder)/([A-Za-z0-9_-]+)(?:/([^/?#]+))?(?:[?#].*)?$";
const FOLDER_URL_RE = new RegExp(FOLDER_URL_PATTERN, "i");
const MAX_PAGES_PER_FOLDER = 100;
const MAX_SUBFOLDERS = 50;

interface LoadFilesResponse {
  readonly html?: string;
  readonly page_title?: string;
  readonly javascript?: string;
}

interface ParsedFolderUrl {
  readonly kind: "shared" | "folder";
  readonly id: string;
  readonly slug?: string;
}

interface FolderTask {
  readonly pageType: "folder" | "nonaccountshared";
  readonly nodeId: string;
}

function parseFolderUrl(url: string): ParsedFolderUrl | null {
  const match = FOLDER_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const kind = match[1].toLowerCase() === "folder" ? "folder" : "shared";
  let slug: string | undefined;
  if (match[3]) {
    try {
      slug = decodeURIComponent(match[3]).replace(/_/g, " ").trim() || undefined;
    } catch {
      slug = match[3].replace(/_/g, " ").trim() || undefined;
    }
  }
  return { kind, id: match[2], slug };
}

function cleanFolderTitle(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  const cleaned = raw
    .replace(/\s+Folder\s*-\s*CyberFile$/i, "")
    .replace(/\s*-\s*CyberFile$/i, "")
    .trim();
  if (cleaned.length === 0 || /^Shared Files\s*&\s*Folders\b/i.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

function hasNextPage(html: string, expectedNext: number): boolean {
  const re =
    /onclick=["']loadImages\('(?:folder|nonaccountshared)',\s*'?\d*'?\s*,\s*(\d+),[^)]*\);\s*return false;["']>\s*<span>\s*Next\s*<\/span>/i;
  const match = re.exec(html);
  return match !== null && Number.parseInt(match[1], 10) === expectedNext;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "cyberfile-folder",
    name: "CyberFile Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [FOLDER_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseFolderUrl(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const parsed = parseFolderUrl(url);
    if (!parsed) {
      throw new Error("invalid cyberfile folder url");
    }

    const pageUrl = `${CYBERFILE_BASE}/${parsed.kind}/${parsed.id}`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (
      pageResp.status === 404 ||
      /\/account(?:\/login)?(?:[?#]|$)/i.test(pageResp.finalUrl) ||
      !pageResp.finalUrl.toLowerCase().includes(parsed.id.toLowerCase())
    ) {
      throw new Error("folder not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`cyberfile folder returned HTTP ${pageResp.status}`);
    }

    const loadMatch = /loadImages\(\s*'(folder|nonaccountshared)'\s*,\s*'(\d*)'/.exec(
      pageResp.text,
    );
    let initialTask: FolderTask;
    if (loadMatch) {
      initialTask = {
        pageType: loadMatch[1] === "folder" ? "folder" : "nonaccountshared",
        nodeId: loadMatch[2],
      };
    } else if (parsed.kind === "shared") {
      initialTask = { pageType: "nonaccountshared", nodeId: "" };
    } else {
      throw new Error("cyberfile folder missing node id");
    }

    let packageName =
      cleanFolderTitle(ctx.html.select(pageResp.text, "title")[0]?.text) ?? parsed.slug;

    const queue: FolderTask[] = [initialTask];
    const visitedNodes = new Set<string>();
    const seenUrls = new Set<string>();
    const links: DecryptedLink[] = [];

    while (queue.length > 0 && visitedNodes.size < MAX_SUBFOLDERS) {
      const task = queue.shift();
      if (!task) {
        break;
      }
      const key = `${task.pageType}:${task.nodeId}`;
      if (visitedNodes.has(key)) {
        continue;
      }
      visitedNodes.add(key);

      for (let page = 1; page <= MAX_PAGES_PER_FOLDER; page += 1) {
        const body =
          `pageType=${encodeURIComponent(task.pageType)}` +
          `&nodeId=${encodeURIComponent(task.nodeId)}` +
          "&perPage=100&filterOrderBy=" +
          "&additionalParams%5BsearchTerm%5D=" +
          "&additionalParams%5BfilterUploadedDateRange%5D=" +
          `&pageStart=${page}`;

        const ajaxResp = await ctx.http.fetch(`${CYBERFILE_BASE}/account/ajax/load_files`, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "X-Requested-With": "XMLHttpRequest",
            Referer: pageResp.finalUrl,
          },
          body,
        });
        if (isChallenge(ajaxResp)) {
          throw blockedError();
        }
        if (ajaxResp.status < 200 || ajaxResp.status >= 300) {
          throw new Error(`cyberfile load_files returned HTTP ${ajaxResp.status}`);
        }

        const data = parseJsonObject<LoadFilesResponse>(ajaxResp.text, "cyberfile load_files");
        if (typeof data.html !== "string" || data.html.length === 0) {
          break;
        }
        if (data.html.includes('id="folderPasswordForm"')) {
          throw new Error("password-protected folder is not supported");
        }

        if (!packageName) {
          packageName = cleanFolderTitle(data.page_title);
        }
        if (!packageName) {
          for (const crumb of ctx.html.select(data.html, "#folderBreadcrumbs a.btn-white")) {
            const cleaned = cleanFolderTitle(crumb.text);
            if (cleaned) {
              packageName = cleaned;
              break;
            }
          }
        }

        const prevCount = links.length;
        for (const el of ctx.html.select(data.html, "[dtfullurl]")) {
          const fileUrl = el.attrs.dtfullurl?.trim();
          if (!fileUrl || seenUrls.has(fileUrl)) {
            continue;
          }
          seenUrls.add(fileUrl);
          const filename = el.attrs.dtfilename?.trim() || el.attrs.dttitle?.trim() || undefined;
          const sizeRaw = el.attrs.dtsizeraw?.trim();
          const sizeBytes =
            sizeRaw && /^\d+$/.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : undefined;
          links.push({ url: fileUrl, filename, sizeBytes });
        }

        let foundSubfolder = false;
        for (const folderEl of ctx.html.select(data.html, ".folderIconLi[folderid]")) {
          const subId = folderEl.attrs.folderid?.trim();
          if (!subId || !/^\d+$/.test(subId)) {
            continue;
          }
          foundSubfolder = true;
          if (!packageName) {
            const subName = ctx.html.select(folderEl.html, ".filename")[0]?.text.trim();
            if (subName) {
              packageName = subName;
            }
          }
          queue.push({ pageType: task.pageType, nodeId: subId });
        }

        if (!hasNextPage(data.html, page + 1) || (links.length === prevCount && !foundSubfolder)) {
          break;
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no files found in folder");
    }

    return {
      packageName: packageName ?? parsed.id,
      links,
    };
  },
});
