import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const SHORT_PATTERN =
  "^https?://(?:we\\.tl|shorturls\\.wetransfer\\.com|go\\.wetransfer\\.com)/([\\w-]+)(?:[/?#].*)?$";
const DOWNLOAD_PATTERN =
  "^https?://(?:[\\w-]+\\.)?wetransfer\\.com/downloads/([a-f0-9]{46})(?:/([a-f0-9]{46}))?/([a-f0-9]{4,12})(?:[/?#].*)?$";
const SHORT_RE = new RegExp(SHORT_PATTERN, "i");
const DOWNLOAD_RE = new RegExp(DOWNLOAD_PATTERN, "i");

interface WtItem {
  readonly id?: string;
  readonly name?: string;
  readonly size?: number;
}

interface WtPrepareResponse {
  readonly state?: string;
  readonly password_protected?: boolean;
  readonly display_name?: string;
  readonly recommended_filename?: string;
  readonly items?: readonly WtItem[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "wetransfer-folder",
    name: "WeTransfer Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [SHORT_PATTERN, DOWNLOAD_PATTERN],
  },

  canHandle(url: string): boolean {
    if (/[?&]file=[a-f0-9]{46}/i.test(url)) {
      return false;
    }
    return SHORT_RE.test(url) || DOWNLOAD_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const pageResp = await ctx.http.fetch(url);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("wetransfer transfer not found");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`wetransfer returned HTTP ${pageResp.status}`);
    }

    const finalUrl = pageResp.finalUrl || url;
    const match = DOWNLOAD_RE.exec(finalUrl);
    if (!match) {
      throw new Error("wetransfer transfer expired or invalid");
    }
    const transferId = match[1];
    const recipientId = match[2];
    const securityHash = match[3];

    const csrfToken = ctx.html.select(pageResp.text, 'meta[name="csrf-token"]')[0]?.attrs.content;
    const body: Record<string, string> = { security_hash: securityHash };
    if (recipientId) {
      body.recipient_id = recipientId;
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      Origin: "https://wetransfer.com",
      Referer: finalUrl,
      "X-Requested-With": "XMLHttpRequest",
    };
    if (csrfToken) {
      headers["X-CSRF-Token"] = csrfToken;
    }

    const prepResp = await ctx.http.fetch(
      `https://wetransfer.com/api/v4/transfers/${transferId}/prepare-download`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      },
    );
    if (isChallenge(prepResp)) {
      throw blockedError();
    }
    if (prepResp.status === 404 || prepResp.status === 410) {
      throw new Error("wetransfer transfer not found");
    }
    if (prepResp.status < 200 || prepResp.status >= 300) {
      throw new Error(`wetransfer prepare-download returned HTTP ${prepResp.status}`);
    }

    const data = parseJsonObject<WtPrepareResponse>(prepResp.text, "wetransfer prepare-download");
    if (data.password_protected) {
      throw new Error("wetransfer transfer is password protected");
    }
    if (data.state !== "downloadable") {
      throw new Error("wetransfer transfer is not downloadable");
    }

    const items = Array.isArray(data.items) ? data.items : [];
    const links: DecryptedLink[] = [];
    for (const item of items) {
      if (typeof item.id !== "string" || item.id.length === 0) {
        continue;
      }
      const query = recipientId ? `?file=${item.id}&recipient=${recipientId}` : `?file=${item.id}`;
      const rawName = typeof item.name === "string" ? item.name.split("/").pop() : undefined;
      links.push({
        url: `https://wetransfer.com/downloads/${transferId}/${securityHash}${query}`,
        filename: rawName && rawName.length > 0 ? rawName : undefined,
        sizeBytes: typeof item.size === "number" && item.size >= 0 ? item.size : undefined,
      });
    }

    if (links.length === 0) {
      throw new Error("no files found in wetransfer transfer");
    }

    const packageName = data.display_name || data.recommended_filename || transferId;
    return { packageName, links };
  },
});
