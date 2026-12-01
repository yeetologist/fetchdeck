import { decodeHtmlEntities, headerValue, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:\\w+\\.)?files\\.fm/(?:down\\.php\\?i=([a-z0-9]+)(?:&n=([^/#?]+))?|f/([a-z0-9]+))(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface MainShareParams {
  readonly one_file?: {
    readonly item_info?: {
      readonly file_name?: string;
    };
  };
}

function parseContentDispositionFilename(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  const star = /filename\*=(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim().replace(/^["']|["']$/g, ""));
    } catch {
      return star.trim();
    }
  }
  const plain = /filename=["']?([^"';\r\n]+)["']?/i.exec(header)?.[1];
  return plain?.trim();
}

function isDownloadableContent(headers: Readonly<Record<string, string>>, status: number): boolean {
  if (status < 200 || status >= 300) {
    return false;
  }
  if (headerValue(headers, "content-disposition")) {
    return true;
  }
  const ct = (headerValue(headers, "content-type") ?? "").toLowerCase();
  return ct.length > 0 && !ct.includes("text/html");
}

function extractPageInfo(
  html: string,
  fileId: string,
  urlFilename?: string,
): { readonly filename?: string; readonly sizeBytes?: number } {
  let filename = /var\s*arrDisplayNames\s*=\s*\["([^"]+)"\]/.exec(html)?.[1];
  if (!filename) {
    const rawArrName = /var\s*arrNames\s*=\s*\["([^"]+)"\]/.exec(html)?.[1];
    if (rawArrName) {
      try {
        filename = decodeURIComponent(rawArrName.replace(/\+/g, " "));
      } catch {
        filename = rawArrName;
      }
    }
  }
  if (!filename) {
    const shareJson = /objMainShareParams\s*=\s*(\{[^\r\n;]+\});/.exec(html)?.[1];
    if (shareJson) {
      try {
        const parsed = parseJsonObject<MainShareParams>(shareJson, "files.fm share params");
        filename = parsed.one_file?.item_info?.file_name;
      } catch {
        // Ignore non-JSON share params.
      }
    }
  }
  if (!filename) {
    filename = urlFilename;
  }
  const sizeStr = /arrSizesInBytes\s*=\s*\[(\d+)\]/.exec(html)?.[1];
  const sizeBytes = sizeStr ? Number.parseInt(sizeStr, 10) : undefined;
  return {
    filename: filename ? decodeHtmlEntities(filename).trim() : `${fileId}`,
    sizeBytes: sizeBytes !== undefined && Number.isFinite(sizeBytes) ? sizeBytes : undefined,
  };
}

function isOfflineHtml(status: number, html: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  return />This link does not contain any files|These files are deleted by the owner<|The expiry date of these files is over<|class=["']deleted_wrapper["']|list_private_upload_msg/i.test(
    html,
  );
}

async function fetchPage(ctx: HostContext, fileId: string) {
  const resp = await ctx.http.fetch(`https://files.fm/f/${fileId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (isOfflineHtml(resp.status, resp.text)) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`files.fm returned HTTP ${resp.status}`);
  }
  return resp;
}

export default defineHosterPlugin({
  manifest: {
    id: "filesfm",
    name: "Files.fm",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const fileId = match[1] ?? match[3];
    const urlFilename = match[2] ? decodeURIComponent(match[2].replace(/\+/g, " ")) : undefined;
    const resp = await fetchPage(ctx, fileId);
    if (!resp) {
      return { state: "offline" };
    }
    const info = extractPageInfo(resp.text, fileId, urlFilename);
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid files.fm url");
    }
    const fileId = match[1] ?? match[3];
    const urlFilename = match[2] ? decodeURIComponent(match[2].replace(/\+/g, " ")) : undefined;
    const resp = await fetchPage(ctx, fileId);
    if (!resp) {
      throw new Error("files.fm file not found");
    }

    const pageInfo = extractPageInfo(resp.text, fileId, urlFilename);
    let dlUrl = `https://files.fm/down.php?i=${fileId}`;
    let head = await ctx.http.fetch(dlUrl, { method: "HEAD" });
    if (isChallenge(head)) {
      throw blockedError();
    }

    if (head.finalUrl.includes("/private")) {
      dlUrl = `https://files.fm/thumb_show.php?i=${fileId}${urlFilename ? `&n=${encodeURIComponent(urlFilename)}` : ""}&refresh1`;
      head = await ctx.http.fetch(dlUrl, { method: "HEAD" });
      if (isChallenge(head)) {
        throw blockedError();
      }
    }

    if (!isDownloadableContent(head.headers, head.status)) {
      if (/new WebTorrentDownloadForm\(\s*'([a-z0-9]+)'\s*\)/i.test(resp.text)) {
        const baseName = pageInfo.filename ?? fileId;
        const torrentName = baseName.toLowerCase().endsWith(".torrent")
          ? baseName
          : `${baseName}.torrent`;
        return {
          url: `https://files.fm/torrent/get_torrent.php?file_hash=${fileId}`,
          filename: torrentName,
        };
      }
      throw new Error("files.fm file is not directly downloadable");
    }

    const headerFilename = parseContentDispositionFilename(
      headerValue(head.headers, "content-disposition"),
    );
    const filename =
      headerFilename && (!urlFilename || headerFilename.length > urlFilename.length)
        ? headerFilename
        : (pageInfo.filename ?? urlFilename ?? fileId);

    return {
      url: dlUrl,
      filename,
    };
  },
});
