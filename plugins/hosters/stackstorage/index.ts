import { headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://([\\w\\-]+)\\.stackstorage\\.com/s/([A-Za-z0-9\\-_]+)/file/([^/?#]+)(?:/([^/?#]+))?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function openShareSession(
  ctx: HostContext,
  subdomain: string,
  shareId: string,
): Promise<
  | { readonly found: false }
  | { readonly found: true; readonly shareToken: string; readonly csrfToken: string }
> {
  const apiUrl = `https://${subdomain}.stackstorage.com/api/v2/share/${shareId}`;
  const resp = await ctx.http.fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: '{"password":""}',
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || resp.status === 503) {
    return { found: false };
  }
  if (resp.status === 401) {
    throw new Error("stackstorage share is password protected");
  }
  if (resp.status === 412) {
    throw new Error("stackstorage share requires an account");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`stackstorage API returned HTTP ${resp.status}`);
  }
  const shareToken = headerValue(resp.headers, "x-sharetoken");
  const csrfToken = headerValue(resp.headers, "x-csrf-token");
  if (!shareToken || !csrfToken) {
    throw new Error("stackstorage session tokens missing");
  }
  return { found: true, shareToken, csrfToken };
}

export default defineHosterPlugin({
  manifest: {
    id: "stackstorage",
    name: "TransIP STACK",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      return { state: "offline" };
    }
    const [, subdomain, shareId, fileId, rawName] = match;
    const session = await openShareSession(ctx, subdomain, shareId);
    if (!session.found) {
      return { state: "offline" };
    }
    const filename = rawName ? safeDecode(rawName) : fileId;
    return {
      state: "online",
      filename,
    };
  },

  async resolveDownload(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid stackstorage url");
    }
    const [, subdomain, shareId, fileId, rawName] = match;
    const session = await openShareSession(ctx, subdomain, shareId);
    if (!session.found) {
      throw new Error("stackstorage share not found");
    }
    const filename = rawName ? safeDecode(rawName) : fileId;
    const dlUrl = `https://${subdomain}.stackstorage.com/api/v2/share/${shareId}/files/${encodeURIComponent(fileId)}/download/${encodeURIComponent(filename)}?contentDisposition=1&CSRF-Token=${encodeURIComponent(session.csrfToken)}`;
    return {
      url: dlUrl,
      filename,
      headers: {
        Cookie: `ShareSession=${session.shareToken}`,
      },
    };
  },
});
