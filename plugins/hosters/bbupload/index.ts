import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://download\\.bbupload\\.(?:to|cc|com)/download\\?v=([A-Z0-9]{8})(?:[&#].*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface ApiData {
  readonly FileName?: string | null;
  readonly filesize?: number | string | null;
  readonly downloadUrl?: string | null;
}

interface ApiResponse {
  readonly status?: string;
  readonly data?: ApiData;
}

async function fetchFile(ctx: HostContext, fid: string): Promise<ApiData> {
  const resp = await ctx.http.fetch(
    `https://download.bbupload.to/ajax.php?action=getdownload&data=${encodeURIComponent(fid)}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("file not found on bbupload");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bbupload api returned HTTP ${resp.status}`);
  }
  const parsed = parseJsonObject<ApiResponse>(resp.text, "bbupload api");
  return parsed.data ?? {};
}

export default defineHosterPlugin({
  manifest: {
    id: "bbupload",
    name: "BBUpload",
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
      throw new Error("invalid bbupload url");
    }
    const data = await fetchFile(ctx, fid);
    if (!data.FileName) {
      return { state: "offline" };
    }
    const rawSize = data.filesize;
    const sizeBytes =
      typeof rawSize === "number"
        ? rawSize
        : typeof rawSize === "string" && /^\d+$/.test(rawSize)
          ? Number(rawSize)
          : undefined;
    return { state: "online", filename: data.FileName, sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid bbupload url");
    }
    const data = await fetchFile(ctx, fid);
    if (!data.FileName) {
      throw new Error("file not found on bbupload");
    }
    if (!data.downloadUrl) {
      throw new Error("bbupload did not return a download url");
    }
    return {
      url: data.downloadUrl,
      filename: data.FileName,
      headers: { "Accept-Encoding": "identity" },
    };
  },
});
