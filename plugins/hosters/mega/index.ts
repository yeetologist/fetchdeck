import {
  base64ToBytes,
  decryptAttributes,
  deriveFileCipher,
  extractDownloadUrl,
  fetchFolderNodes,
  MegaApiError,
  megaApiCall,
} from "../../lib/mega.ts";
import { defineHosterPlugin } from "../../sdk/index.ts";

const FILE_NEW_PATTERN =
  "^https?://(?:www\\.)?mega\\.(?:co\\.)?nz/(?:file|embed)/([A-Za-z0-9]+)#([A-Za-z0-9_-]+)(?:[/?#].*)?$";
const FILE_OLD_PATTERN =
  "^https?://(?:www\\.)?mega\\.(?:co\\.)?nz/#(?:!|%21)([A-Za-z0-9]+)(?:!|%21)([A-Za-z0-9_-]+)(?:[/?#].*)?$";
const FOLDER_FILE_PATTERN =
  "^https?://(?:www\\.)?mega\\.(?:co\\.)?nz/folder/([A-Za-z0-9]+)#([A-Za-z0-9_-]+)/file/([A-Za-z0-9]+)(?:[/?#].*)?$";

const FILE_NEW_RE = new RegExp(FILE_NEW_PATTERN, "i");
const FILE_OLD_RE = new RegExp(FILE_OLD_PATTERN, "i");
const FOLDER_FILE_RE = new RegExp(FOLDER_FILE_PATTERN, "i");

type ParsedMegaTarget =
  | { readonly kind: "file"; readonly handle: string; readonly key: string }
  | {
      readonly kind: "folder-file";
      readonly folderHandle: string;
      readonly folderKey: string;
      readonly nodeHandle: string;
    };

function parseMegaTarget(url: string): ParsedMegaTarget | null {
  const folderFile = FOLDER_FILE_RE.exec(url);
  if (folderFile) {
    return {
      kind: "folder-file",
      folderHandle: folderFile[1],
      folderKey: folderFile[2],
      nodeHandle: folderFile[3],
    };
  }
  const fileNew = FILE_NEW_RE.exec(url);
  if (fileNew) {
    return { kind: "file", handle: fileNew[1], key: fileNew[2] };
  }
  const fileOld = FILE_OLD_RE.exec(url);
  if (fileOld) {
    return { kind: "file", handle: fileOld[1], key: fileOld[2] };
  }
  return null;
}

interface GetFileResponse {
  readonly s?: number;
  readonly at?: string;
  readonly g?: unknown;
}

export default defineHosterPlugin({
  manifest: {
    id: "mega",
    name: "MEGA",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [FOLDER_FILE_PATTERN, FILE_NEW_PATTERN, FILE_OLD_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseMegaTarget(url) !== null;
  },

  async checkOnline(ctx, url) {
    const target = parseMegaTarget(url);
    if (!target) {
      throw new Error("invalid mega url");
    }

    if (target.kind === "file") {
      try {
        const res = await megaApiCall<GetFileResponse>(ctx, { a: "g", p: target.handle });
        if (typeof res.at !== "string" || typeof res.s !== "number") {
          return { state: "offline" };
        }
        const keyBytes = base64ToBytes(target.key);
        const attrs = decryptAttributes(ctx, res.at, keyBytes);
        return {
          state: "online",
          filename: attrs.n,
          sizeBytes: res.s,
        };
      } catch (err) {
        if (err instanceof MegaApiError && err.offline) {
          return { state: "offline" };
        }
        throw err;
      }
    }

    try {
      const nodes = await fetchFolderNodes(ctx, target.folderHandle, target.folderKey);
      const file = nodes.find((n) => n.kind === "file" && n.handle === target.nodeHandle);
      if (!file) {
        return { state: "offline" };
      }
      return {
        state: "online",
        filename: file.name,
        sizeBytes: file.sizeBytes,
      };
    } catch (err) {
      if (err instanceof MegaApiError && err.offline) {
        return { state: "offline" };
      }
      throw err;
    }
  },

  async resolveDownload(ctx, url) {
    const target = parseMegaTarget(url);
    if (!target) {
      throw new Error("invalid mega url");
    }

    if (target.kind === "file") {
      const res = await megaApiCall<GetFileResponse>(ctx, {
        a: "g",
        g: 1,
        ssl: 2,
        p: target.handle,
      });
      const downloadUrl = extractDownloadUrl(res.g);
      const keyBytes = base64ToBytes(target.key);
      const { cipher } = deriveFileCipher(keyBytes);
      const filename =
        typeof res.at === "string" ? decryptAttributes(ctx, res.at, keyBytes).n : undefined;
      return {
        url: downloadUrl,
        filename,
        cipher,
      };
    }

    const nodes = await fetchFolderNodes(ctx, target.folderHandle, target.folderKey);
    const file = nodes.find((n) => n.kind === "file" && n.handle === target.nodeHandle);
    if (!file) {
      throw new Error("mega: file not found in folder");
    }
    const res = await megaApiCall<GetFileResponse>(
      ctx,
      { a: "g", g: 1, ssl: 2, n: target.nodeHandle },
      target.folderHandle,
    );
    const downloadUrl = extractDownloadUrl(res.g);
    const { cipher } = deriveFileCipher(file.keyBytes);
    return {
      url: downloadUrl,
      filename: file.name,
      cipher,
    };
  },
});
