import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS: readonly string[] = [
  "^https?://(?:www\\.)?sendgb\\.com/(?:[a-z]{2}/)?download/([A-Za-z0-9]+)/?(?:[?#].*)?$",
  "^https?://(?:www\\.)?sendgb\\.com/upload/\\?utm_source=([A-Za-z0-9]+)(?:&.*)?$",
  "^https?://(?:www\\.)?sendgb\\.com/([A-Za-z0-9]{8,})/?(?:[?#].*)?$",
];
const URL_REGEXES = URL_PATTERNS.map((p) => new RegExp(p, "i"));

interface SendgbFile {
  readonly selection_id?: string;
  readonly name?: string;
  readonly size?: number;
  readonly is_unlocked?: boolean;
}

interface SendgbTransferResponse {
  readonly ok?: boolean;
  readonly is_protected?: boolean;
  readonly is_unlocked?: boolean;
  readonly transfer_name?: string;
  readonly files?: readonly SendgbFile[];
}

function extractTransferId(url: string): string | null {
  for (const re of URL_REGEXES) {
    const match = re.exec(url);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "sendgb-folder",
    name: "SendGB Transfers",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return extractTransferId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const transferId = extractTransferId(url);
    if (!transferId) {
      throw new Error("invalid sendgb url");
    }

    const resp = await ctx.http.fetch(`https://api.sendgb.com/api/download/${transferId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("sendgb transfer not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sendgb API returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<SendgbTransferResponse>(resp.text, "sendgb transfer");
    if (data.ok !== true) {
      throw new Error("sendgb transfer not found");
    }
    if (data.is_protected === true && data.is_unlocked !== true) {
      throw new Error("sendgb transfer is password protected");
    }

    const files = Array.isArray(data.files) ? data.files : [];
    const links: DecryptedLink[] = [];
    for (const file of files) {
      const unlocked = file.is_unlocked !== undefined ? file.is_unlocked : data.is_unlocked;
      if (unlocked !== true || typeof file.selection_id !== "string" || !file.selection_id) {
        continue;
      }
      links.push({
        url: `https://www.sendgb.com/download/${transferId}/file/${encodeURIComponent(file.selection_id)}`,
        filename: file.name?.trim() || file.selection_id,
        sizeBytes:
          typeof file.size === "number" && Number.isFinite(file.size) ? file.size : undefined,
      });
    }

    if (links.length === 0) {
      throw new Error("no unlocked files in sendgb transfer");
    }

    return {
      packageName: data.transfer_name?.trim() || transferId,
      links,
    };
  },
});
