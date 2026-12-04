import { type GofileEntry, gofileContents, gofileToken } from "../../lib/gofile.ts";
import { type DecryptedLink, defineDecrypterPlugin } from "../../sdk/index.ts";

const FOLDER_RE = /^https?:\/\/(?:www\.)?gofile\.io\/(?:#download#|d\/)([A-Za-z0-9-]+)/i;
const SHARE_RE = /^https?:\/\/(?:www\.)?gofile\.io\/\?c=([A-Za-z0-9-]+)(?:$|#(?!file=))/i;

function checkAccess(status: string | undefined, data: GofileEntry | undefined): GofileEntry {
  if (status !== "ok" || !data) {
    throw new Error(`gofile contents failed: ${status ?? "unknown"}`);
  }
  if (data.canAccess === false) {
    throw new Error("gofile link is private");
  }
  if (data.passwordStatus === "passwordRequired" || data.passwordStatus === "passwordWrong") {
    throw new Error("gofile link needs a password");
  }
  return data;
}

function fileLink(folderId: string, fileId: string, entry: GofileEntry): DecryptedLink {
  return {
    url: `https://gofile.io/?c=${folderId}#file=${fileId}`,
    filename: entry.name?.trim() || undefined,
    sizeBytes: entry.size && entry.size > 0 ? entry.size : undefined,
  };
}

function listLinks(folderId: string, data: GofileEntry): DecryptedLink[] {
  if (data.type === "file") {
    return [fileLink(folderId, data.id ?? folderId, data)];
  }
  if (data.type !== "folder") {
    throw new Error("gofile link has an unsupported type");
  }
  const out: DecryptedLink[] = [];
  for (const [childId, child] of Object.entries(data.children ?? {})) {
    if (child.type === "file") {
      out.push(fileLink(folderId, childId, child));
    } else if (child.type === "folder" && child.code) {
      out.push({ url: `https://gofile.io/d/${child.code}` });
    }
  }
  return out;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gofile-crawler",
    name: "Gofile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?gofile\\.io/(?:#download#|d/)[A-Za-z0-9-]+",
      "^https?://(?:www\\.)?gofile\\.io/\\?c=[A-Za-z0-9-]+",
    ],
  },

  canHandle(url: string): boolean {
    return FOLDER_RE.test(url) || SHARE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const folderId = FOLDER_RE.exec(url)?.[1] ?? SHARE_RE.exec(url)?.[1];
    if (!folderId) {
      throw new Error("invalid gofile url");
    }
    const token = await gofileToken(ctx);
    const response = await gofileContents(ctx, folderId, token);
    const data = checkAccess(response.status, response.data);
    const links = listLinks(folderId, data);
    const name = data.type === "folder" ? data.name?.trim() : undefined;
    if (links.length === 0) {
      throw new Error("gofile folder is empty");
    }
    return {
      packageName: name || folderId,
      links,
    };
  },
});
