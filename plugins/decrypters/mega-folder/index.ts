import { type DecryptedFolderNode, fetchFolderNodes } from "../../lib/mega.ts";
import { type DecryptedLink, defineDecrypterPlugin } from "../../sdk/index.ts";

const FOLDER_NEW_PATTERN =
  "^https?://(?:www\\.)?mega\\.(?:co\\.)?nz/folder/([A-Za-z0-9]+)#([A-Za-z0-9_-]+)(?:/folder/([A-Za-z0-9]+))?/?$";
const FOLDER_OLD_PATTERN =
  "^https?://(?:www\\.)?mega\\.(?:co\\.)?nz/#F(?:!|%21)([A-Za-z0-9]+)(?:!|%21)([A-Za-z0-9_-]+)(?:(?:!|%21)([A-Za-z0-9]+))?$";

const FOLDER_NEW_RE = new RegExp(FOLDER_NEW_PATTERN, "i");
const FOLDER_OLD_RE = new RegExp(FOLDER_OLD_PATTERN, "i");

interface ParsedFolderUrl {
  readonly folderHandle: string;
  readonly folderKey: string;
  readonly subHandle?: string;
}

function parseFolderUrl(url: string): ParsedFolderUrl | null {
  const modern = FOLDER_NEW_RE.exec(url);
  if (modern) {
    return {
      folderHandle: modern[1],
      folderKey: modern[2],
      subHandle: modern[3] || undefined,
    };
  }
  const legacy = FOLDER_OLD_RE.exec(url);
  if (legacy) {
    return {
      folderHandle: legacy[1],
      folderKey: legacy[2],
      subHandle: legacy[3] || undefined,
    };
  }
  return null;
}

function collectDescendantFolders(
  folders: readonly DecryptedFolderNode[],
  rootHandle: string,
): Set<string> {
  const included = new Set<string>([rootHandle]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (!included.has(folder.handle) && included.has(folder.parent)) {
        included.add(folder.handle);
        changed = true;
      }
    }
  }
  return included;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mega-folder",
    name: "MEGA Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [FOLDER_NEW_PATTERN, FOLDER_OLD_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseFolderUrl(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const parsed = parseFolderUrl(url);
    if (!parsed) {
      throw new Error("invalid mega folder url");
    }

    const nodes = await fetchFolderNodes(ctx, parsed.folderHandle, parsed.folderKey);
    const folders = nodes.filter((n) => n.kind === "folder");
    const folderHandles = new Set(folders.map((f) => f.handle));
    const rootFolder = folders.find((f) => !folderHandles.has(f.parent));

    let packageName = rootFolder?.name ?? parsed.folderHandle;
    let allowedParents: Set<string> | null = null;

    if (parsed.subHandle) {
      const target = folders.find((f) => f.handle === parsed.subHandle);
      if (!target) {
        throw new Error("mega: subfolder not found");
      }
      packageName = target.name;
      allowedParents = collectDescendantFolders(folders, target.handle);
    }

    const links: DecryptedLink[] = [];
    for (const node of nodes) {
      if (node.kind !== "file") {
        continue;
      }
      if (allowedParents && !allowedParents.has(node.parent)) {
        continue;
      }
      links.push({
        url: `https://mega.nz/folder/${parsed.folderHandle}#${parsed.folderKey}/file/${node.handle}`,
        filename: node.name,
        sizeBytes: node.sizeBytes,
      });
    }

    if (links.length === 0) {
      throw new Error("mega: no files found in folder");
    }

    return {
      packageName,
      links,
    };
  },
});
