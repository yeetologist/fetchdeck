import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ITEM_PATTERN =
  "^https?://(?:[\\w-]+\\.)?wetransfer\\.com/downloads/([a-f0-9]{46})/([a-f0-9]{4,12})\\?file=([a-f0-9]{46})(?:&recipient=([a-f0-9]{46}))?$";
const ITEM_RE = new RegExp(ITEM_PATTERN, "i");

interface WtDownloadResponse {
  readonly direct_link?: string;
  readonly error?: string;
  readonly message?: string;
}

async function resolveWtFile(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; downloadUrl: string }> {
  const match = ITEM_RE.exec(url);
  if (!match) {
    throw new Error("invalid wetransfer item url");
  }
  const transferId = match[1];
  const securityHash = match[2];
  const fileId = match[3];
  const recipientId = match[4];

  const referer = recipientId
    ? `https://wetransfer.com/downloads/${transferId}/${recipientId}/${securityHash}`
    : `https://wetransfer.com/downloads/${transferId}/${securityHash}`;

  const pageResp = await ctx.http.fetch(referer);
  if (isChallenge(pageResp)) {
    throw blockedError();
  }
  if (pageResp.status === 404 || pageResp.status === 410) {
    return { found: false };
  }
  if (pageResp.status < 200 || pageResp.status >= 300) {
    throw new Error(`wetransfer returned HTTP ${pageResp.status}`);
  }

  const csrfToken = ctx.html.select(pageResp.text, 'meta[name="csrf-token"]')[0]?.attrs.content;
  const domainUserId = /user\s*:\s*\{\s*"key"\s*:\s*"([^"]+)"/.exec(pageResp.text)?.[1];

  const payload: Record<string, unknown> = {
    security_hash: securityHash,
    intent: "single_file",
    file_ids: [fileId],
  };
  if (recipientId) {
    payload.recipient_id = recipientId;
  }
  if (domainUserId) {
    payload.domain_user_id = domainUserId;
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    Origin: "https://wetransfer.com",
    Referer: referer,
    "X-Requested-With": "XMLHttpRequest",
  };
  if (csrfToken) {
    headers["X-CSRF-Token"] = csrfToken;
  }

  const dlResp = await ctx.http.fetch(
    `https://wetransfer.com/api/v4/transfers/${transferId}/download`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
  );
  if (isChallenge(dlResp)) {
    throw blockedError();
  }
  if (dlResp.status === 404 || dlResp.status === 410) {
    return { found: false };
  }
  if (dlResp.status === 403) {
    const err = parseJsonObject<WtDownloadResponse>(dlResp.text, "wetransfer download");
    throw new Error(err.message || "wetransfer download forbidden");
  }
  if (dlResp.status < 200 || dlResp.status >= 300) {
    throw new Error(`wetransfer download returned HTTP ${dlResp.status}`);
  }

  const data = parseJsonObject<WtDownloadResponse>(dlResp.text, "wetransfer download");
  if (data.error === "invalid_transfer") {
    return { found: false };
  }
  if (data.error) {
    throw new Error(data.error);
  }
  if (!data.direct_link) {
    throw new Error("wetransfer returned no direct_link");
  }
  return { found: true, downloadUrl: data.direct_link };
}

export default defineHosterPlugin({
  manifest: {
    id: "wetransfer",
    name: "WeTransfer",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [ITEM_PATTERN],
  },

  canHandle(url: string): boolean {
    return ITEM_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const res = await resolveWtFile(ctx, url);
    if (!res.found) {
      return { state: "offline" };
    }
    return { state: "online" };
  },

  async resolveDownload(ctx, url) {
    const res = await resolveWtFile(ctx, url);
    if (!res.found) {
      throw new Error("file not found on wetransfer");
    }
    return { url: res.downloadUrl };
  },
});
