import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?dropmb\\.com/share/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://dropmb.com";

interface ShareFile {
  readonly id?: string | number;
  readonly name?: string;
  readonly size?: string | number;
}

interface Share {
  readonly name?: string;
  readonly files?: readonly ShareFile[];
}

function text(value: string | number | undefined): string | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : undefined;
  }
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function count(value: string | number | undefined): number | undefined {
  const size = typeof value === "number" ? value : Number(value);
  return Number.isFinite(size) && size > 0 ? size : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dropmb",
    name: "DropMB",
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
      throw new Error("invalid dropmb url");
    }
    const referer = `${BASE}/share/${folderId}`;

    const token = await ctx.http.fetch(`${BASE}/api/shares/${folderId}/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Referer: referer,
      },
      body: "{}",
    });
    if (isChallenge(token)) {
      throw blockedError();
    }
    if (token.status === 404) {
      throw new Error("share not found on dropmb");
    }
    if (token.status === 401 || token.status === 403) {
      throw new Error("dropmb share is password protected");
    }
    if (token.status < 200 || token.status >= 300) {
      throw new Error(`dropmb token returned HTTP ${token.status}`);
    }

    const resp = await ctx.http.fetch(`${BASE}/api/shares/${folderId}`, {
      headers: { Accept: "application/json", Referer: referer },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("share not found on dropmb");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropmb share returned HTTP ${resp.status}`);
    }
    const share = parseJsonObject<Share>(resp.text, "dropmb share");

    const links: Array<{ url: string; filename?: string; sizeBytes?: number }> = [];
    for (const file of share.files ?? []) {
      const fileId = text(file.id);
      if (!fileId) {
        continue;
      }
      links.push({
        url: `${BASE}/api/shares/${folderId}/files/${fileId}`,
        filename: text(file.name),
        sizeBytes: count(file.size),
      });
    }
    if (links.length === 0) {
      throw new Error("dropmb share has no files");
    }
    return { packageName: text(share.name), links };
  },
});
