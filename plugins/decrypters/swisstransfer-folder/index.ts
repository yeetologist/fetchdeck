import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?swisstransfer\\.com/(dl?)/([a-z0-9\\-]+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface SwisstransferLegacyFile {
  readonly UUID?: string;
  readonly fileName?: string;
  readonly fileSizeInBytes?: number;
  readonly receivedSizeInBytes?: number;
}

interface SwisstransferLegacyData {
  readonly type?: string;
  readonly downloadHost?: string;
  readonly downloadCounterCredit?: number;
  readonly deletedDate?: string | null;
  readonly containerUUID?: string;
  readonly container?: {
    readonly message?: string;
    readonly sizeUploaded?: number;
    readonly files?: readonly SwisstransferLegacyFile[];
  };
}

interface SwisstransferLegacyRoot {
  readonly data?: SwisstransferLegacyData;
}

interface SwisstransferInertiaFile {
  readonly id?: string;
  readonly path?: string;
  readonly size?: number;
}

interface SwisstransferInertiaPage {
  readonly component?: string;
  readonly props?: {
    readonly transfer?: {
      readonly title?: string;
      readonly message?: string;
      readonly files?: readonly SwisstransferInertiaFile[];
    };
  };
}

async function decryptLegacy(ctx: HostContext, linkUuid: string) {
  const resp = await ctx.http.fetch(
    `https://www.swisstransfer.com/api/links/${encodeURIComponent(linkUuid)}`,
    { headers: { Accept: "application/json, text/plain, */*" } },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("swisstransfer link not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`swisstransfer API returned HTTP ${resp.status}`);
  }
  const root = parseJsonObject<SwisstransferLegacyRoot>(resp.text, "swisstransfer API");
  const data = root.data;
  if (!data) {
    throw new Error("swisstransfer link not found");
  }
  if (data.type === "need_password" || data.type === "wrong_password") {
    throw new Error("swisstransfer transfer is password protected");
  }
  if (
    data.type?.toLowerCase() === "expired" ||
    data.deletedDate ||
    (typeof data.downloadCounterCredit === "number" && data.downloadCounterCredit <= 0)
  ) {
    throw new Error("swisstransfer transfer expired or unavailable");
  }
  const dlHost = data.downloadHost;
  const container = data.container;
  const files = container?.files ?? [];
  if (!dlHost || files.length === 0) {
    throw new Error("swisstransfer transfer has no downloadable files");
  }

  const packageName = container?.message?.trim() || linkUuid;
  const credit = data.downloadCounterCredit;
  if (typeof credit === "number" && credit > 0 && files.length > credit && files.length > 1) {
    const zipName = `swisstransfer_${data.containerUUID || linkUuid}.zip`;
    return {
      packageName,
      links: [
        {
          url: `https://${dlHost}/api/download/${encodeURIComponent(linkUuid)}`,
          filename: zipName,
          sizeBytes:
            typeof container?.sizeUploaded === "number" && container.sizeUploaded >= 0
              ? container.sizeUploaded
              : undefined,
        },
      ],
    };
  }

  const links: DecryptedLink[] = [];
  for (const file of files) {
    if (!file.UUID) {
      continue;
    }
    const size = file.fileSizeInBytes ?? file.receivedSizeInBytes;
    links.push({
      url: `https://${dlHost}/api/download/${encodeURIComponent(linkUuid)}/${encodeURIComponent(file.UUID)}`,
      filename: file.fileName?.trim() || file.UUID,
      sizeBytes: typeof size === "number" && size >= 0 ? size : undefined,
    });
  }
  if (links.length === 0) {
    throw new Error("swisstransfer transfer has no downloadable files");
  }
  return { packageName, links };
}

async function decryptInertia(ctx: HostContext, linkUuid: string) {
  const resp = await ctx.http.fetch(
    `https://www.swisstransfer.com/dl/${encodeURIComponent(linkUuid)}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("swisstransfer link not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`swisstransfer returned HTTP ${resp.status}`);
  }
  const jsonMatch = /data-page=["']app["'][^>]*>([\s\S]*?)<\/script>/i.exec(resp.text);
  const rawJson = jsonMatch
    ? decodeHtmlEntities(jsonMatch[1]).trim()
    : resp.text.trim().startsWith("{")
      ? resp.text.trim()
      : null;
  if (!rawJson) {
    throw new Error("swisstransfer page data not found");
  }
  const page = parseJsonObject<SwisstransferInertiaPage>(rawJson, "swisstransfer page");
  if (page.component?.startsWith("errors/")) {
    throw new Error("swisstransfer link not found");
  }
  const transfer = page.props?.transfer;
  if (!transfer) {
    throw new Error("swisstransfer transfer is password protected");
  }
  const files = transfer.files ?? [];
  if (files.length === 0) {
    throw new Error("swisstransfer transfer has no files");
  }
  const packageName = transfer.title?.trim() || transfer.message?.trim() || linkUuid;
  const links: DecryptedLink[] = [];
  for (const file of files) {
    if (!file.id) {
      continue;
    }
    links.push({
      url: `https://www.swisstransfer.com/dl/${encodeURIComponent(linkUuid)}/file/${encodeURIComponent(file.id)}`,
      filename: file.path?.trim() || file.id,
      sizeBytes: typeof file.size === "number" && file.size >= 0 ? file.size : undefined,
    });
  }
  if (links.length === 0) {
    throw new Error("swisstransfer transfer has no files");
  }
  return { packageName, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "swisstransfer-folder",
    name: "SwissTransfer Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid swisstransfer url");
    }
    const mode = match[1].toLowerCase();
    const linkUuid = match[2];
    if (mode === "dl") {
      return decryptInertia(ctx, linkUuid);
    }
    return decryptLegacy(ctx, linkUuid);
  },
});
