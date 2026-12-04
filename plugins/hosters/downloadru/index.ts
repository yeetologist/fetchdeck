import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?download\\.ru/files/([A-Za-z0-9]{8})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://download.ru";

interface FileObject {
  readonly name?: string;
  readonly size?: number | string;
  readonly is_dir?: boolean;
  readonly inline?: boolean;
  readonly secure_url?: string;
}

interface FileResponse {
  readonly object?: FileObject;
  readonly message?: string;
}

type Loaded =
  | { readonly found: false }
  | { readonly found: true; name: string; sizeBytes?: number; downloadUrl: string };

function toBytes(raw: number | string | undefined): number | undefined {
  if (typeof raw === "number") {
    return raw > 0 ? raw : undefined;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    return parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

async function loadFile(ctx: HostContext, fid: string): Promise<Loaded> {
  const resp = await ctx.http.fetch(`${BASE}/files/${fid}.json`, {
    headers: { Accept: "application/json, text/plain, */*", Referer: `${BASE}/files/${fid}` },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 400 || resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`download.ru returned HTTP ${resp.status}`);
  }
  const file = parseJsonObject<FileResponse>(resp.text, "download.ru file").object;
  if (!file || file.is_dir === true) {
    return { found: false };
  }
  if (!file.secure_url) {
    throw new Error("download.ru returned no secure url");
  }
  return {
    found: true,
    name: file.name?.trim() || fid,
    sizeBytes: toBytes(file.size),
    downloadUrl: `${file.secure_url}?inline=${file.inline === true ? "true" : "false"}`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "downloadru",
    name: "download.ru",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const file = await loadFile(ctx, fid);
    if (!file.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: file.name, sizeBytes: file.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid download.ru url");
    }
    const file = await loadFile(ctx, fid);
    if (!file.found) {
      throw new Error("file not found on download.ru");
    }
    return { url: file.downloadUrl, filename: file.name };
  },
});
