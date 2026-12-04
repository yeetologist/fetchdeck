import { type GofileEntry, gofileContents, gofileToken } from "../../lib/gofile.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const FILE_RE =
  /^https?:\/\/(?:www\.)?gofile\.io\/\?c=([A-Za-z0-9-]+)#file=([A-Za-z0-9-]+)(?:[/?#].*)?$/i;

interface Target {
  readonly entry: GofileEntry;
  readonly token: string;
}

async function target(ctx: HostContext, url: string): Promise<Target | null> {
  const match = FILE_RE.exec(url);
  if (!match) {
    throw new Error("invalid gofile file url");
  }
  const [, folderId, fileId] = match;
  const token = await gofileToken(ctx);
  const response = await gofileContents(ctx, folderId, token);
  if (response.status !== "ok" || !response.data) {
    return null;
  }
  const data = response.data;
  const entry = data.type === "file" && data.id === fileId ? data : data.children?.[fileId];
  return entry ? { entry, token } : null;
}

function directUrl(entry: GofileEntry): string | null {
  const url = entry.link ?? entry.directLink;
  return url && url.length > 0 ? url : null;
}

export default defineHosterPlugin({
  manifest: {
    id: "gofile",
    name: "Gofile",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://(?:www\\.)?gofile\\.io/\\?c=[A-Za-z0-9-]+#file=[A-Za-z0-9-]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return FILE_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const found = await target(ctx, url);
    if (!found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: found.entry.name?.trim() || undefined,
      sizeBytes: found.entry.size && found.entry.size > 0 ? found.entry.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const found = await target(ctx, url);
    const download = found ? directUrl(found.entry) : null;
    if (!found || !download) {
      throw new Error("gofile file not found");
    }
    return {
      url: download,
      filename: found.entry.name?.trim() || undefined,
      headers: { Cookie: `accountToken=${found.token}` },
    };
  },
});
