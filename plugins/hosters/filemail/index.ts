import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:filemail\\.com/d/([A-Za-z0-9]+)|fil\\.email/([A-Za-z0-9]+))/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface FilemailFile {
  readonly filename?: string;
  readonly filesize?: number;
  readonly downloadurl?: string;
}

interface FilemailTransfer {
  readonly message?: string;
  readonly isexpired?: boolean;
  readonly size?: number;
  readonly compressedfileurl?: string;
  readonly files?: readonly FilemailFile[];
}

interface FilemailResponse {
  readonly transfer?: FilemailTransfer;
}

async function resolveTransferId(ctx: HostContext, url: string): Promise<string | null> {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  if (match[1]) {
    return match[1];
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  const target = resp.headers.location ?? resp.finalUrl;
  const idMatch = /\/d\/([A-Za-z0-9]+)/i.exec(target);
  return idMatch ? idMatch[1] : null;
}

async function fetchTransfer(
  ctx: HostContext,
  url: string,
): Promise<
  { found: false } | { found: true; filename: string; sizeBytes?: number; downloadUrl: string }
> {
  const transferId = await resolveTransferId(ctx, url);
  if (!transferId) {
    return { found: false };
  }
  const apiUrl = `https://www.filemail.com/api/transfer/get?filesLimit=100&skipreg=false&transferid=${encodeURIComponent(transferId)}`;
  const resp = await ctx.http.fetch(apiUrl, {
    headers: { Accept: "application/json, text/plain, */*" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.status === 500) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filemail API returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<FilemailResponse>(resp.text, "filemail API");
  const transfer = body.transfer;
  if (!transfer || transfer.isexpired) {
    return { found: false };
  }
  const files = transfer.files ?? [];
  if (files.length === 1) {
    const file = files[0];
    if (!file.downloadurl) {
      return { found: false };
    }
    return {
      found: true,
      filename: file.filename?.trim() || transferId,
      sizeBytes:
        typeof file.filesize === "number" && file.filesize >= 0 ? file.filesize : undefined,
      downloadUrl: file.downloadurl,
    };
  }
  if (!transfer.compressedfileurl) {
    return { found: false };
  }
  const msg = transfer.message?.trim();
  return {
    found: true,
    filename: msg ? `${transferId}_${msg}.zip` : `${transferId}.zip`,
    sizeBytes: typeof transfer.size === "number" && transfer.size >= 0 ? transfer.size : undefined,
    downloadUrl: transfer.compressedfileurl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filemail",
    name: "Filemail",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchTransfer(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchTransfer(ctx, url);
    if (!info.found) {
      throw new Error("filemail transfer not found or expired");
    }
    return {
      url: info.downloadUrl,
      filename: info.filename,
    };
  },
});
