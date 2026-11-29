import {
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

function parseJson(text: string): FileInfoResponse {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as FileInfoResponse;
    }
  } catch {
    // Handled below as an invalid API response.
  }
  throw new Error("pixeldrain returned invalid JSON");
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

  const data = parseJson(resp.text);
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

export default defineHosterPlugin({
  manifest: {
    id: "pixeldrain",
    name: "Pixeldrain",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:pixeldrain\\.(?:com|net|nl|biz|tech|dev)|pixeldra\\.in)/(?:u|api/file)/[A-Za-z0-9]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return extractFileId(url) !== null;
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

  async resolveDownload(ctx, url) {
    const fileId = extractFileId(url);
    if (!fileId) {
      throw new Error("invalid pixeldrain file url");
    }
    const info = await fetchFileInfo(ctx, fileId);
    if (!info.found) {
      throw new Error("file not found");
    }

    let downloadUrl = `${API_BASE}/file/${fileId}?download`;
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
