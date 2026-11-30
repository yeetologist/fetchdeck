import { bytesToBase64 } from "../../lib/mega.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://pixeldrain.com/api";
const FILE_URL_RE =
  /^https?:\/\/(?:www\.)?(?:pixeldrain\.(?:com|net|nl|biz|tech|dev)|pixeldra\.in)\/(?:u|api\/file)\/([A-Za-z0-9]+)(?:[/?#].*)?$/i;
const RECAPTCHA_SITE_KEY = "6Lfbzz4UAAAAAAaBgox1R7jU0axiGneLDkOA-PKf";

interface FileInfoResponse {
  readonly success?: boolean;
  readonly value?: string;
  readonly message?: string;
  readonly name?: string;
  readonly size?: number;
  readonly availability?: string;
  readonly abuse_type?: string;
}

interface UserResponse {
  readonly success?: boolean;
  readonly value?: string;
  readonly message?: string;
  readonly subscription?: { readonly type?: string };
}

type InfoOutcome =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly filename?: string;
      readonly sizeBytes?: number;
      readonly captchaRequired: boolean;
    };

function extractFileId(url: string): string | null {
  const match = FILE_URL_RE.exec(url);
  return match ? match[1] : null;
}

function parseJson<T>(text: string): T {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // Handled below as an invalid API response.
  }
  throw new Error("pixeldrain returned invalid JSON");
}

/** API keys go in the password field and authenticate with HTTP basic auth (`:key`). */
function basicAuth(key: string): string {
  return `Basic ${bytesToBase64(Uint8Array.from(`:${key}`, (c) => c.charCodeAt(0)))}`;
}

async function fetchFileInfo(ctx: HostContext, fileId: string): Promise<InfoOutcome> {
  const resp = await ctx.http.fetch(`${API_BASE}/file/${fileId}/info`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pixeldrain info returned HTTP ${resp.status}`);
  }

  const data = parseJson<FileInfoResponse>(resp.text);
  if (data.success === false) {
    if (data.value === "not_found") {
      return { found: false };
    }
    throw new Error(data.message || data.value || "pixeldrain API error");
  }
  if (typeof data.abuse_type === "string" && data.abuse_type.length > 0) {
    return { found: false };
  }

  return {
    found: true,
    filename: typeof data.name === "string" && data.name.length > 0 ? data.name : undefined,
    sizeBytes: typeof data.size === "number" && Number.isFinite(data.size) ? data.size : undefined,
    captchaRequired:
      typeof data.availability === "string" && /_captcha_required$/i.test(data.availability),
  };
}

async function fetchUser(ctx: HostContext, key: string): Promise<UserResponse> {
  const resp = await ctx.http.fetch(`${API_BASE}/user`, {
    headers: { Authorization: basicAuth(key) },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 401 || resp.status === 403) {
    throw accountError("invalid", "pixeldrain rejected the API key");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pixeldrain user returned HTTP ${resp.status}`);
  }
  const data = parseJson<UserResponse>(resp.text);
  if (data.success === false) {
    if (data.value === "authentication_failed") {
      throw accountError("invalid", data.message || "pixeldrain rejected the API key");
    }
    throw new Error(data.message || data.value || "pixeldrain API error");
  }
  return data;
}

export default defineHosterPlugin({
  manifest: {
    id: "pixeldrain",
    name: "Pixeldrain",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:pixeldrain\\.(?:com|net|nl|biz|tech|dev)|pixeldra\\.in)/(?:u|api/file)/[A-Za-z0-9]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return extractFileId(url) !== null;
  },

  // The API key in the password field is sent with every call, so no session is stored.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const user = await fetchUser(ctx, account.password);
      const tier = (user.subscription?.type ?? "free").toLowerCase();
      return {
        valid: true,
        premium: tier !== "free",
        session: undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid pixeldrain file url");
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url, account) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid pixeldrain file url");
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      throw new Error("file not found");
    }

    let downloadUrl = `${API_BASE}/file/${fileId}?download`;
    if (account && account.password.length > 0) {
      // A signed-in account (free or paid) skips the rate-limit captcha; the key travels as a header.
      // shortcut: a key revoked after login is only noticed by the host, not per download.
      return {
        url: downloadUrl,
        filename: info.filename,
        headers: { Authorization: basicAuth(account.password) },
      };
    }
    if (info.captchaRequired) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "recaptcha-v2",
        siteKey: RECAPTCHA_SITE_KEY,
        pageUrl: `https://pixeldrain.com/u/${fileId}`,
      });
      downloadUrl += `&recaptcha_response=${encodeURIComponent(token)}`;
    }

    return {
      url: downloadUrl,
      filename: info.filename,
    };
  },
});
