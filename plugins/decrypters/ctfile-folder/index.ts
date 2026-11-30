import {
  decodeHtmlEntities,
  parseHumanSize,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const HOSTS =
  "(?:ctfile\\.com|ctdisk\\.com|400gb\\.com|pipipan\\.com|t00y\\.com|bego\\.cc|72k\\.us|tc5\\.us|545c\\.com|sn9\\.us|089u\\.com|u062\\.com|474b\\.com|590m\\.com|n802\\.com)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/(dir|d)/(\\d+)-(\\d+)(?:-([a-f0-9]+))?(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");
const WEBAPI_BASE = "https://webapi.ctfile.com";
const MAX_PAGES = 100;
const PAGE_SIZE = 100;

interface CtDirResponse {
  readonly code?: number;
  readonly message?: string;
  readonly file?: {
    readonly url?: string;
    readonly folder_name?: string;
  };
}

interface CtFolderPageResponse {
  readonly iTotalRecords?: number;
  readonly aaData?: readonly (readonly unknown[])[];
}

function queryParam(url: string, key: string): string | undefined {
  const re = new RegExp(`[?&]${key}=([^&#]+)`, "i");
  const raw = re.exec(url)?.[1];
  if (!raw) {
    return undefined;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ctfile-folder",
    name: "CTFile Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid ctfile folder url");
    }
    const host = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? "ctfile.com";
    const baseFolderUrl = url.replace(/[?#].*$/, "");
    const folderPath = match[1];
    const userId = match[2];
    const folderId = match[3];
    const folderHash = match[4];
    const dStr = folderHash ? `${userId}-${folderId}-${folderHash}` : `${userId}-${folderId}`;
    const subFolderId = queryParam(url, "d") ?? "undefined";
    const fk = queryParam(url, "fk") ?? "";
    const passcode = queryParam(url, "p") ?? "";

    const ajaxHeaders = {
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      Origin: `https://${host}`,
      Referer: url,
    };

    const dirQuery =
      `path=${encodeURIComponent(folderPath)}` +
      `&d=${encodeURIComponent(dStr)}` +
      `&folder_id=${encodeURIComponent(subFolderId)}` +
      `&fk=${encodeURIComponent(fk)}` +
      "&token=0&ref=" +
      `&url=${encodeURIComponent(url)}` +
      `&passcode=${encodeURIComponent(passcode)}`;

    const dirResp = await ctx.http.fetch(`${WEBAPI_BASE}/getdir.php?${dirQuery}`, {
      headers: ajaxHeaders,
    });
    if (isChallenge(dirResp)) {
      throw blockedError();
    }
    if (dirResp.status === 404 || dirResp.status === 410) {
      throw new Error("folder not found on ctfile");
    }
    if (dirResp.status < 200 || dirResp.status >= 300) {
      throw new Error(`ctfile getdir returned HTTP ${dirResp.status}`);
    }

    const dirData = parseJsonObject<CtDirResponse>(dirResp.text, "ctfile getdir");
    const code = dirData.code ?? 0;
    if (code === 401 || code === 423) {
      throw new Error("ctfile folder is password protected");
    }
    if (code !== 200 || !dirData.file?.url) {
      throw new Error(
        dirData.message ? `ctfile: ${dirData.message}` : "folder not found on ctfile",
      );
    }

    const listUrl = resolveRelativeUrl(`${WEBAPI_BASE}/`, dirData.file.url);
    if (!listUrl) {
      throw new Error("invalid ctfile folder api url");
    }
    const packageName = dirData.file.folder_name?.trim() || undefined;
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const start = page * PAGE_SIZE;
      const sep = listUrl.includes("?") ? "&" : "?";
      const pageUrl = `${listUrl}${sep}iDisplayLength=${PAGE_SIZE}&iDisplayStart=${start}`;
      const pageResp = await ctx.http.fetch(pageUrl, { headers: ajaxHeaders });
      if (isChallenge(pageResp)) {
        throw blockedError();
      }
      if (pageResp.status < 200 || pageResp.status >= 300) {
        throw new Error(`ctfile folder list returned HTTP ${pageResp.status}`);
      }

      const pageData = parseJsonObject<CtFolderPageResponse>(pageResp.text, "ctfile folder list");
      const items = Array.isArray(pageData.aaData) ? pageData.aaData : [];
      if (items.length === 0) {
        break;
      }

      let added = 0;
      for (const row of items) {
        if (!Array.isArray(row) || row.length < 3) {
          continue;
        }
        const html0 = String(row[0] ?? "");
        const html1 = String(row[1] ?? "");
        const sizeStr = String(row[2] ?? "");

        const sub1 = /onclick=["']load_subdir\((\d+)\)["'][^>]*>([^<]+)<\/a>/i.exec(html1);
        const sub2 = /load_subdir\((\d+),\s*['"]([a-f0-9]+)['"]\)/i.exec(html1);
        const subId = sub1?.[1] ?? sub2?.[1] ?? /value=["']d(\d+)["']/i.exec(html0)?.[1];
        if (subId) {
          const subHash = sub2?.[2];
          const subUrl = subHash
            ? `${baseFolderUrl}?d=${subId}&fk=${subHash}`
            : `${baseFolderUrl}?d=${subId}`;
          if (!seen.has(subUrl)) {
            seen.add(subUrl);
            links.push(subUrl);
            added += 1;
          }
          continue;
        }

        const fileId = /value=["']f(\d+)["']/i.exec(html0)?.[1];
        if (!fileId) {
          continue;
        }
        const fileUrl = `https://ctfile.com/fs/${userId}-${fileId}`;
        if (seen.has(fileUrl)) {
          continue;
        }
        seen.add(fileUrl);
        const rawName = />([^<]+)<\/a>/i.exec(html1)?.[1];
        links.push({
          url: fileUrl,
          filename: rawName ? decodeHtmlEntities(rawName).trim() : undefined,
          sizeBytes: parseHumanSize(sizeStr),
        });
        added += 1;
      }

      if (items.length < PAGE_SIZE || added === 0) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("ctfile folder is empty");
    }
    return { packageName, links };
  },
});
