import { parseJsonObject } from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ITEM_PATTERN =
  "^https?://(?:[\\w-]+\\.)?wetransfer\\.com/downloads/([a-f0-9]{46})/([a-f0-9]{4,12})\\?file=([a-f0-9]{46})(?:&recipient=([a-f0-9]{46}))?$";
const ITEM_RE = new RegExp(ITEM_PATTERN, "i");

const ACCOUNT_URL = "https://wetransfer.com/adroit/api/v1/users/me";

interface WtDownloadResponse {
  readonly direct_link?: string;
  readonly error?: string;
  readonly message?: string;
}

interface WtUser {
  readonly email?: string;
  readonly subscriptions?: readonly {
    readonly subscription?: { readonly status?: string; readonly tier?: string };
  }[];
}

/** The password field holds the exported token JSON; the access token is the account session. */
function readToken(password: string): { token: string; expiresAt?: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(password);
  } catch {
    parsed = undefined;
  }
  if (parsed === null || typeof parsed !== "object") {
    throw accountError("invalid", "wetransfer: paste the exported login token JSON as password");
  }
  const root = parsed as Record<string, unknown>;
  const data =
    root.data !== null && typeof root.data === "object"
      ? (root.data as Record<string, unknown>)
      : undefined;
  const token = data?.access_token ?? root.access_token;
  if (typeof token !== "string" || token.length === 0) {
    throw accountError("invalid", "wetransfer: the pasted token JSON has no access token");
  }
  const until = data?.expiresAt;
  return {
    token,
    expiresAt: typeof until === "number" && Number.isFinite(until) ? until : undefined,
  };
}

function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, "x-app-origin": "decoupled" };
}

async function fetchUser(ctx: HostContext, token: string): Promise<WtUser> {
  const resp = await ctx.http.fetch(ACCOUNT_URL, { headers: bearer(token) });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 401 || resp.status === 403) {
    throw accountError("invalid", "wetransfer rejected the login token");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`wetransfer account returned HTTP ${resp.status}`);
  }
  return parseJsonObject<WtUser>(resp.text, "wetransfer account");
}

async function resolveWtFile(
  ctx: HostContext,
  url: string,
  token: string | undefined,
): Promise<{ found: false } | { found: true; downloadUrl: string }> {
  const match = ITEM_RE.exec(url);
  if (!match) {
    throw new Error("invalid wetransfer item url");
  }
  const transferId = match[1];
  const securityHash = match[2];
  const fileId = match[3];
  const recipientId = match[4];
  const auth = token === undefined ? undefined : bearer(token);

  const referer = recipientId
    ? `https://wetransfer.com/downloads/${transferId}/${recipientId}/${securityHash}`
    : `https://wetransfer.com/downloads/${transferId}/${securityHash}`;

  const pageResp = await ctx.http.fetch(referer, auth === undefined ? {} : { headers: auth });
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
  if (auth) {
    Object.assign(headers, auth);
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
  if (dlResp.status === 401 && token !== undefined) {
    // The stored token is gone; the core drops it and logs in once more (ADR-033).
    throw accountError("invalid", "wetransfer session rejected");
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
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [ITEM_PATTERN],
  },

  canHandle(url: string): boolean {
    return ITEM_RE.test(url);
  },

  // Token login only: the exported access token in the password field, validated against the API.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const { token, expiresAt } = readToken(account.password);
      if (expiresAt !== undefined && expiresAt <= Date.now()) {
        throw accountError("invalid", "wetransfer login token expired");
      }
      const user = await fetchUser(ctx, token);
      const premium = (user.subscriptions ?? []).some((entry) => {
        const sub = entry.subscription;
        return (
          (sub?.status ?? "").toLowerCase() === "active" &&
          (sub?.tier ?? "free").toLowerCase() !== "free"
        );
      });
      return { valid: true, premium, expiresAt, session: token };
    });
  },

  async checkOnline(ctx, url) {
    const res = await resolveWtFile(ctx, url, undefined);
    if (!res.found) {
      return { state: "offline" };
    }
    return { state: "online" };
  },

  async resolveDownload(ctx, url, account) {
    // With an account, the token rides along; it is what unlocks transfers that need a signed-in
    // downloader. Without one the download is anonymous, exactly as before.
    const res = await resolveWtFile(ctx, url, account?.session);
    if (!res.found) {
      throw new Error("file not found on wetransfer");
    }
    return { url: res.downloadUrl };
  },
});
