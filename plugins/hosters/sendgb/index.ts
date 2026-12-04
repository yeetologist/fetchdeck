import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?sendgb\\.com/(?:[a-z]{2}/)?download/([A-Za-z0-9]+)/file/([^/?#]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface SendgbFile {
  readonly selection_id?: string;
  readonly name?: string;
  readonly size?: number;
  readonly key?: string;
  readonly is_unlocked?: boolean;
}

interface SendgbDownloadInfo {
  readonly ok?: boolean;
  readonly is_unlocked?: boolean;
  readonly files?: readonly SendgbFile[];
}

interface SendgbPresignResponse {
  readonly ok?: boolean;
  readonly url?: string;
}

async function fetchSelectedFile(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | {
      readonly found: true;
      readonly transferId: string;
      readonly filename: string;
      readonly sizeBytes?: number;
      readonly key?: string;
    }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const transferId = match[1];
  const selectionId = decodeURIComponent(match[2]);

  const resp = await ctx.http.fetch(`https://api.sendgb.com/api/download/${transferId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`sendgb API returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<SendgbDownloadInfo>(resp.text, "sendgb download info");
  if (data.ok !== true || !Array.isArray(data.files)) {
    return { found: false };
  }
  const file = data.files.find((f) => f.selection_id === selectionId);
  if (!file) {
    return { found: false };
  }
  const unlocked = file.is_unlocked !== undefined ? file.is_unlocked : data.is_unlocked;
  if (unlocked !== true) {
    return { found: false };
  }

  return {
    found: true,
    transferId,
    filename: file.name?.trim() || selectionId,
    sizeBytes: typeof file.size === "number" && Number.isFinite(file.size) ? file.size : undefined,
    key: typeof file.key === "string" ? file.key : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sendgb",
    name: "SendGB",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchSelectedFile(ctx, url);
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
    const info = await fetchSelectedFile(ctx, url);
    if (!info.found) {
      throw new Error("file not found on sendgb");
    }
    if (!info.key) {
      throw new Error("sendgb storage key missing");
    }

    const presignUrl = `https://api.sendgb.com/api/download/${info.transferId}/presign?key=${encodeURIComponent(info.key)}`;
    const presignResp = await ctx.http.fetch(presignUrl);
    if (isChallenge(presignResp)) {
      throw blockedError();
    }
    if (presignResp.status < 200 || presignResp.status >= 300) {
      throw new Error(`sendgb presign returned HTTP ${presignResp.status}`);
    }

    const presign = parseJsonObject<SendgbPresignResponse>(presignResp.text, "sendgb presign");
    if (
      presign.ok !== true ||
      typeof presign.url !== "string" ||
      !/^https?:\/\//i.test(presign.url)
    ) {
      throw new Error("sendgb presigned url missing");
    }

    return {
      url: presign.url,
      filename: info.filename,
    };
  },
});
