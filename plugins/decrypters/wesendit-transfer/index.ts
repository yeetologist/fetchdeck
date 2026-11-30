import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const API_DETAILS = "https://api-prod.wesendit.com/web2/api/files/transfers/public/details";
const URL_PATTERN =
  "^https?://(?:www\\.)?(?:wesendit\\.com|w-si\\.link)/(?:dl/)?([A-Za-z0-9]+)(?:/([A-Za-z0-9]+))?(?:[?#].*)?$";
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

export default defineDecrypterPlugin({
  manifest: {
    id: "wesendit-transfer",
    name: "WeSendIt Transfer",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const folderId = URL_RE.exec(url)?.[1];
    if (!folderId) {
      throw new Error("invalid wesendit url");
    }
    if (folderId === folderId.toLowerCase()) {
      throw new Error("not a wesendit transfer id");
    }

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
      throw new Error("transfer not found on wesendit");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`wesendit details returned HTTP ${resp.status}`);
    }

    const details = parseJsonObject<TransferDetails>(resp.text, "wesendit transfer details");
    const publicId = details.publicId?.trim() || folderId;
    const links = (details.files ?? [])
      .filter(
        (file): file is TransferFile & { readonly id: number } =>
          typeof file?.id === "number" && Number.isFinite(file.id),
      )
      .map((file) => ({
        url: `https://www.wesendit.com/${publicId}/${file.id}`,
        filename: file.name?.trim() || undefined,
        sizeBytes: typeof file.size === "number" ? file.size : undefined,
      }));
    if (links.length === 0) {
      throw new Error("wesendit transfer has no files");
    }

    return {
      packageName: details.name?.trim() || publicId,
      links,
    };
  },
});
