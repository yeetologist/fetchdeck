import { parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILE_URL_RE =
  /^https?:\/\/(?:commons\.wikimedia\.org|[a-z]{2}\.wikipedia\.org)\/wiki\/File:[^?#]+/i;

interface ImageInfo {
  readonly url?: string;
  readonly size?: number;
}

interface PageEntry {
  readonly missing?: string;
  readonly imageinfo?: readonly ImageInfo[];
}

interface QueryResponse {
  readonly query?: { readonly pages?: Record<string, PageEntry> };
}

function fileTitle(url: string): string | null {
  const parts = splitOriginAndPath(url);
  if (!parts) {
    return null;
  }
  if (!parts.path.startsWith("/wiki/")) {
    return null;
  }
  const raw = parts.path.slice("/wiki/".length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function fileName(title: string): string {
  const colon = title.indexOf(":");
  return (colon >= 0 ? title.slice(colon + 1) : title).trim() || title;
}

type FileInfo =
  | { readonly found: false }
  | { readonly found: true; readonly url: string; readonly sizeBytes?: number };

async function fetchFileInfo(ctx: HostContext, url: string): Promise<FileInfo> {
  const parts = splitOriginAndPath(url);
  const title = fileTitle(url);
  if (!parts || !title) {
    return { found: false };
  }
  const apiUrl = `${parts.origin}/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url%7Csize%7Cmime&titles=${encodeURIComponent(title)}`;
  const resp = await ctx.http.fetch(apiUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`wikimedia api returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<QueryResponse>(resp.text, "wikimedia");
  const pages = data.query?.pages;
  const page = pages ? Object.values(pages)[0] : undefined;
  const info = page?.imageinfo?.[0];
  if (!page || page.missing !== undefined || !info?.url) {
    return { found: false };
  }
  return {
    found: true,
    url: info.url,
    sizeBytes: typeof info.size === "number" && info.size > 0 ? info.size : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "wikimedia-commons",
    name: "Wikimedia Commons",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: [
      "^https?://commons\\.wikimedia\\.org/wiki/File:[^?#]+",
      "^https?://[a-z]{2}\\.wikipedia\\.org/wiki/File:[^?#]+",
    ],
  },

  canHandle(url: string): boolean {
    return FILE_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const title = fileTitle(url);
    const info = await fetchFileInfo(ctx, url);
    if (!info.found || !title) {
      return { state: "offline" };
    }
    return { state: "online", filename: fileName(title), sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const title = fileTitle(url);
    const info = await fetchFileInfo(ctx, url);
    if (!info.found || !title) {
      throw new Error("file not found");
    }
    return { url: info.url, filename: fileName(title) };
  },
});
