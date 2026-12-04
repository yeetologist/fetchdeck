import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:(?:www|app)\\.)?(?:mediafire\\.com|mfi\\.re)/.+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const SINGLE_FILE_RE =
  /^https?:\/\/(?:(?:www|app)\.)?(?:mediafire\.com|mfi\.re)\/(?:(?:download|file|file_premium|listen|watch|view)\/|download\.php\?|i\?|\?[a-z0-9]+(?:[&#].*)?$|[a-z0-9_-]*\?[a-z0-9=&]*quickkey=)/i;
const FOLDER_ID_RE = /^[A-Za-z0-9]{13}$/;
const API_BASE = "https://www.mediafire.com/api/1.5";
const MAX_CHUNKS = 50;

interface MediafireFolderInfo {
  readonly name?: string;
  readonly file_count?: string | number;
  readonly folder_count?: string | number;
}

interface MediafireFileEntry {
  readonly quickkey?: string;
  readonly filename?: string;
  readonly size?: string | number;
}

interface MediafireSubfolderEntry {
  readonly folderkey?: string;
}

interface MediafireFolderContent {
  readonly more_chunks?: string;
  readonly files?: readonly MediafireFileEntry[];
  readonly folders?: readonly MediafireSubfolderEntry[];
}

interface MediafireApiResponse {
  readonly response?: {
    readonly result?: string;
    readonly message?: string;
    readonly folder_info?: MediafireFolderInfo;
    readonly folder_content?: MediafireFolderContent;
  };
}

async function apiGet(
  ctx: HostContext,
  command: string,
  params: Record<string, string>,
): Promise<NonNullable<MediafireApiResponse["response"]>> {
  const qs = Object.entries({ ...params, response_format: "json" })
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const resp = await ctx.http.fetch(`${API_BASE}/${command}?${qs}`, {
    headers: {
      Accept: "*/*",
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const parsed = parseJsonObject<MediafireApiResponse>(resp.text, `mediafire ${command}`);
  const inner = parsed.response;
  if (!inner) {
    throw new Error(`mediafire ${command}: missing response payload`);
  }
  if (inner.result?.toLowerCase() === "error") {
    throw new Error(inner.message || `mediafire ${command} returned error`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mediafire ${command} returned HTTP ${resp.status}`);
  }
  return inner;
}

function buildSingleFileLink(quickkey: string, filename?: string): DecryptedLink {
  const cleanName = filename ? decodeHtmlEntities(filename).trim() : undefined;
  const encoded = cleanName ? `/${encodeURIComponent(cleanName)}` : "";
  return {
    url: `https://www.mediafire.com/file/${quickkey}${encoded}`,
    filename: cleanName && cleanName.length > 0 ? cleanName : undefined,
  };
}

async function crawlFolder(
  ctx: HostContext,
  folderKey: string,
): Promise<{ readonly packageName?: string; readonly links: DecryptedLink[] }> {
  if (!FOLDER_ID_RE.test(folderKey)) {
    throw new Error("invalid mediafire folder key");
  }
  const infoResp = await apiGet(ctx, "folder/get_info.php", { folder_key: folderKey });
  const folderInfo = infoResp.folder_info;
  if (!folderInfo) {
    throw new Error("mediafire folder info missing");
  }
  const filesNum = Number.parseInt(String(folderInfo.file_count ?? "0"), 10) || 0;
  const foldersNum = Number.parseInt(String(folderInfo.folder_count ?? "0"), 10) || 0;
  if (filesNum === 0 && foldersNum === 0) {
    throw new Error("mediafire folder is empty");
  }

  const packageName = folderInfo.name ? decodeHtmlEntities(folderInfo.name).trim() : undefined;
  const links: DecryptedLink[] = [];

  if (filesNum > 0) {
    for (let chunk = 1; chunk <= MAX_CHUNKS; chunk++) {
      const contentResp = await apiGet(ctx, "folder/get_content.php", {
        folder_key: folderKey,
        content_type: "files",
        chunk: String(chunk),
      });
      const content = contentResp.folder_content;
      for (const file of content?.files ?? []) {
        if (!file.quickkey) {
          continue;
        }
        const entry = buildSingleFileLink(file.quickkey, file.filename);
        const rawSize = file.size !== undefined ? Number(file.size) : Number.NaN;
        links.push({
          ...entry,
          sizeBytes: Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : undefined,
        });
      }
      if (content?.more_chunks?.toLowerCase() !== "yes") {
        break;
      }
    }
  }

  if (foldersNum > 0) {
    for (let chunk = 1; chunk <= MAX_CHUNKS; chunk++) {
      const contentResp = await apiGet(ctx, "folder/get_content.php", {
        folder_key: folderKey,
        content_type: "folders",
        chunk: String(chunk),
      });
      const content = contentResp.folder_content;
      for (const sub of content?.folders ?? []) {
        if (sub.folderkey) {
          links.push({ url: `https://www.mediafire.com/folder/${sub.folderkey}` });
        }
      }
      if (content?.more_chunks?.toLowerCase() !== "yes") {
        break;
      }
    }
  }

  return {
    packageName: packageName && packageName.length > 0 ? packageName : undefined,
    links,
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mediafire-folder",
    name: "MediaFire Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    if (!URL_RE.test(url)) {
      return false;
    }
    if (SINGLE_FILE_RE.test(url)) {
      return false;
    }
    return true;
  },

  async decryptLinks(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid mediafire url");
    }

    const multiRaw =
      /^https?:\/\/[^/]+\/\?([a-z0-9,]+)/i.exec(url)?.[1] ??
      /\/folder\/([a-z0-9,]+)(?:\/shared)?/i.exec(url)?.[1];
    if (multiRaw) {
      const ids = multiRaw.split(",").filter((s) => s.length > 0);
      if (ids.length === 1 && FOLDER_ID_RE.test(ids[0])) {
        return crawlFolder(ctx, ids[0]);
      }
      const links: DecryptedLink[] = ids.map((id) =>
        FOLDER_ID_RE.test(id)
          ? { url: `https://www.mediafire.com/folder/${id}` }
          : buildSingleFileLink(id),
      );
      return { links };
    }

    let folderKey = /\/folder\/([a-z0-9]+)/i.exec(url)?.[1];
    if (!folderKey) {
      const pageResp = await ctx.http.fetch(url);
      if (isChallenge(pageResp)) {
        throw blockedError();
      }
      if (pageResp.status === 404 || pageResp.status === 410) {
        throw new Error("mediafire folder not found");
      }
      if (pageResp.status < 200 || pageResp.status >= 300) {
        throw new Error(`mediafire returned HTTP ${pageResp.status}`);
      }
      folderKey =
        /sharekey=([a-z0-9]+)/i.exec(pageResp.text)?.[1] ??
        /afI\s*=\s*"([a-z0-9]+)"/i.exec(pageResp.text)?.[1];
      if (!folderKey) {
        throw new Error("mediafire folder key not found");
      }
    }

    return crawlFolder(ctx, folderKey);
  },
});
