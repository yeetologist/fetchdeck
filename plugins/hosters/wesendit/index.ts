import { headerValue, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const API_DETAILS = "https://api-prod.wesendit.com/web2/api/files/transfers/public/details";
const API_DOWNLOAD = "https://api-prod.wesendit.com/web2/api/files/transfers/download";
const URL_PATTERN = "^https?://(?:www\\.)?wesendit\\.com/([A-Za-z0-9]+)/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TransferFile {
  readonly id?: number;
  readonly name?: string;
  readonly size?: number;
}

interface TransferDetails {
  readonly publicId?: string;
  readonly name?: string;
  readonly files?: readonly TransferFile[];
}

interface DownloadResponse {
  readonly downloadUrl?: string;
}

export default defineHosterPlugin({
  manifest: {
    id: "wesendit",
    name: "WeSendIt",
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
    const folderId = match[1];
    const fileId = Number.parseInt(match[2], 10);
    const resp = await ctx.http.fetch(API_DETAILS, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        Origin: "https://www.wesendit.com",
        Referer: "https://www.wesendit.com/",
      },
      body: JSON.stringify({ publicId: folderId }),
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`wesendit details returned HTTP ${resp.status}`);
    }
    const details = parseJsonObject<TransferDetails>(resp.text, "wesendit transfer details");
    const file = details.files?.find((entry) => entry.id === fileId);
    if (!file) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: file.name?.trim() || undefined,
      sizeBytes: typeof file.size === "number" ? file.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid wesendit url");
    }
    const folderId = match[1];
    const fileId = Number.parseInt(match[2], 10);

    const detailsResp = await ctx.http.fetch(API_DETAILS, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        Origin: "https://www.wesendit.com",
        Referer: "https://www.wesendit.com/",
      },
      body: JSON.stringify({ publicId: folderId }),
    });
    if (isChallenge(detailsResp)) {
      throw blockedError();
    }
    if (detailsResp.status === 404) {
      throw new Error("transfer not found on wesendit");
    }
    if (detailsResp.status < 200 || detailsResp.status >= 300) {
      throw new Error(`wesendit details returned HTTP ${detailsResp.status}`);
    }
    const details = parseJsonObject<TransferDetails>(detailsResp.text, "wesendit transfer details");
    const file = details.files?.find((entry) => entry.id === fileId);
    if (!file) {
      throw new Error("file not found in wesendit transfer");
    }

    const home = await ctx.http.fetch("https://www.wesendit.com/");
    if (isChallenge(home)) {
      throw blockedError();
    }
    const address = headerValue(home.headers, "cloudfront-viewer-address");
    if (!address) {
      throw new Error("wesendit downloader address not available");
    }
    const ip = address.replace(/:\d+$/, "");

    const downloadResp = await ctx.http.fetch(API_DOWNLOAD, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
        Origin: "https://www.wesendit.com",
        Referer: "https://www.wesendit.com/",
      },
      body: JSON.stringify({
        downloaderIpAddress: ip,
        fileId,
        isDownloadAll: false,
        publicId: folderId,
      }),
    });
    if (isChallenge(downloadResp)) {
      throw blockedError();
    }
    if (downloadResp.status < 200 || downloadResp.status >= 300) {
      throw new Error(`wesendit download returned HTTP ${downloadResp.status}`);
    }
    const result = parseJsonObject<DownloadResponse>(downloadResp.text, "wesendit download");
    if (!result.downloadUrl) {
      throw new Error("wesendit download url not found");
    }
    return {
      url: result.downloadUrl,
      filename: file.name?.trim() || undefined,
      headers: { Referer: "https://www.wesendit.com/" },
    };
  },
});
