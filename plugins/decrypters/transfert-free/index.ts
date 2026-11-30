import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://transfert\\.free\\.fr/([A-Za-z0-9]{2,})(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.scw.iliad.fr/freetransfert/v2";

interface TransferFile {
  readonly path: string;
  readonly size?: number;
}

interface TransferResponse {
  readonly files?: readonly TransferFile[];
}

interface FileResponse {
  readonly url?: string;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "transfert-free",
    name: "Free Transfert",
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
      throw new Error("invalid transfert.free.fr url");
    }
    const transferId = match[1];
    // Site pages such as /upload have no digits; transfer ids always contain one.
    if (!/\d/.test(transferId)) {
      throw new Error("transfer not found on transfert.free.fr");
    }

    const resp = await ctx.http.fetch(`${API_BASE}/transfers/${encodeURIComponent(transferId)}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("transfer not found on transfert.free.fr");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`transfert.free.fr returned HTTP ${resp.status}`);
    }
    const transfer = parseJsonObject<TransferResponse>(resp.text, "transfert.free.fr");
    const files = transfer.files ?? [];
    if (files.length === 0) {
      throw new Error("transfert.free.fr transfer has no files");
    }

    const links: { url: string; filename: string; sizeBytes?: number }[] = [];
    for (const file of files) {
      const query = `transferKey=${encodeURIComponent(transferId)}&path=${encodeURIComponent(file.path)}`;
      const fileResp = await ctx.http.fetch(`${API_BASE}/files?${query}`);
      if (isChallenge(fileResp)) {
        throw blockedError();
      }
      if (fileResp.status < 200 || fileResp.status >= 300) {
        throw new Error(`transfert.free.fr file lookup returned HTTP ${fileResp.status}`);
      }
      const resolved = parseJsonObject<FileResponse>(fileResp.text, "transfert.free.fr file");
      if (!resolved.url) {
        throw new Error("transfert.free.fr file lookup returned no url");
      }
      links.push({
        url: resolved.url,
        filename: file.path,
        sizeBytes: typeof file.size === "number" ? file.size : undefined,
      });
    }

    return links.length > 1 ? { packageName: transferId, links } : { links };
  },
});
