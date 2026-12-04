import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(\\d+\\.gigafile\\.nu)/(\\d+-[a-z0-9]+)#(file|zip)=([a-z0-9-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface GigafileApiResponse {
  readonly status?: number | string;
  readonly file_status?: number | string;
  readonly filename?: string;
}

const PLACEHOLDER_FILENAME = "ファイル名が置換されました※DLしたファイルは、原題まま表示されます";

function isValidFilename(name: string | undefined): name is string {
  if (!name || name.trim().length === 0) {
    return false;
  }
  return !name.includes(PLACEHOLDER_FILENAME);
}

function parseGigafileUrl(url: string): {
  host: string;
  contentId: string;
  kind: "file" | "zip";
  fileId: string;
} | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return {
    host: match[1].toLowerCase(),
    contentId: match[2],
    kind: match[3].toLowerCase() === "zip" ? "zip" : "file",
    fileId: match[4],
  };
}

async function fetchApiFilename(
  ctx: HostContext,
  host: string,
  fileId: string,
): Promise<{ online: boolean; filename?: string }> {
  const resp = await ctx.http.fetch(
    `https://${host}/get_uploaded_file_name_jx.php?file=${encodeURIComponent(fileId)}`,
    { headers: { Accept: "application/json, text/javascript, */*; q=0.01" } },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { online: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`gigafile API returned HTTP ${resp.status}`);
  }
  const data = parseJsonObject<GigafileApiResponse>(resp.text, "gigafile API");
  if (String(data.status ?? "") !== "0") {
    return { online: false };
  }
  const rawName = typeof data.filename === "string" ? decodeHtmlEntities(data.filename).trim() : "";
  return {
    online: true,
    filename: isValidFilename(rawName) ? rawName : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "gigafile",
    name: "GigaFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const parsed = parseGigafileUrl(url);
    if (!parsed) {
      return { state: "offline" };
    }
    const info = await fetchApiFilename(ctx, parsed.host, parsed.fileId);
    if (!info.online) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename ?? (parsed.kind === "zip" ? `${parsed.fileId}.zip` : parsed.fileId),
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseGigafileUrl(url);
    if (!parsed) {
      throw new Error("invalid gigafile url");
    }
    const pageUrl = `https://${parsed.host}/${parsed.contentId}`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (
      pageResp.status === 404 ||
      pageResp.status === 410 ||
      (pageResp.finalUrl && !pageResp.finalUrl.includes(parsed.contentId))
    ) {
      throw new Error("file not found on gigafile");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`gigafile returned HTTP ${pageResp.status}`);
    }
    if (/alert\(\s*["']ダウンロードキーが異なります/.test(pageResp.text)) {
      throw new Error("gigafile file is password protected");
    }

    const ajaxHost =
      /var\s+dl_ajax_server\s*=\s*["']([^"']+)["']/.exec(pageResp.text)?.[1]?.trim() || parsed.host;
    let filename: string | undefined;
    try {
      const apiInfo = await fetchApiFilename(ctx, ajaxHost, parsed.fileId);
      if (!apiInfo.online) {
        throw new Error("file not found on gigafile");
      }
      filename = apiInfo.filename;
    } catch (err) {
      if (err instanceof Error && err.message.includes("not found")) {
        throw err;
      }
    }

    const endpoint = parsed.kind === "zip" ? "dl_zip.php" : "download.php";
    const downloadUrl = `https://${parsed.host}/${endpoint}?file=${encodeURIComponent(parsed.fileId)}`;
    return {
      url: downloadUrl,
      filename: filename ?? (parsed.kind === "zip" ? `${parsed.fileId}.zip` : parsed.fileId),
      headers: {
        Referer: pageResp.finalUrl || pageUrl,
      },
    };
  },
});
