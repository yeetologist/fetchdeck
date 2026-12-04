import { parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:[\\w\\-]+\\.)?fromsmash\\.com/([^/?#]+)/?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED_SLUGS = new Set([
  "about",
  "blog",
  "contact",
  "en",
  "es",
  "faq",
  "features",
  "fr",
  "de",
  "it",
  "login",
  "pricing",
  "pt",
  "signup",
  "terms-policies",
]);
const MAX_PAGES = 100;
const PAGE_LIMIT = 9;

interface SmashAccountResponse {
  readonly account?: {
    readonly token?: {
      readonly token?: string;
    };
  };
}

interface SmashTargetResponse {
  readonly target?: {
    readonly target?: string;
    readonly url?: string;
  };
}

interface SmashPreviewResponse {
  readonly transfer?: {
    readonly status?: string;
    readonly title?: string;
  };
}

interface SmashFile {
  readonly id?: string;
  readonly name?: string;
  readonly size?: number;
  readonly download?: string;
}

interface SmashFilesResponse {
  readonly files?: readonly SmashFile[];
  readonly next?: string | null;
}

function apiHeaders(host: string, token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Origin: `https://${host}`,
    Referer: `https://${host}`,
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchAuthToken(ctx: HostContext, host: string): Promise<string> {
  const resp = await ctx.http.fetch("https://iam.eu-central-1.fromsmash.co/account", {
    method: "POST",
    headers: apiHeaders(host),
    body: "{}",
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`fromsmash auth returned HTTP ${resp.status}`);
  }
  const parsed = parseJsonObject<SmashAccountResponse>(resp.text, "fromsmash auth");
  const token = parsed.account?.token?.token?.trim();
  if (!token) {
    throw new Error("fromsmash auth token missing");
  }
  return token;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "fromsmash-folder",
    name: "Smash Transfer",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const match = URL_RE.exec(url);
    if (!match) {
      return false;
    }
    return !RESERVED_SLUGS.has(match[1].toLowerCase());
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match || RESERVED_SLUGS.has(match[1].toLowerCase())) {
      throw new Error("invalid fromsmash url");
    }
    const slug = match[1];
    const parts = splitOriginAndPath(url);
    const host = parts ? parts.origin.replace(/^https?:\/\//i, "") : "fromsmash.com";

    const token = await fetchAuthToken(ctx, host);
    const targetUrl = `https://link.fromsmash.co/target/${host}%2F${encodeURIComponent(slug)}?version=10-2019`;
    const targetResp = await ctx.http.fetch(targetUrl, {
      headers: {
        Accept: "application/json, text/plain, */*",
        Authorization: `Bearer ${token}`,
      },
    });
    if (isChallenge(targetResp)) {
      throw blockedError();
    }
    if (targetResp.status === 404 || targetResp.status === 410) {
      throw new Error("fromsmash transfer not found");
    }
    if (targetResp.status < 200 || targetResp.status >= 300) {
      throw new Error(`fromsmash target lookup returned HTTP ${targetResp.status}`);
    }
    const targetData = parseJsonObject<SmashTargetResponse>(targetResp.text, "fromsmash target");
    const transferId = targetData.target?.target?.trim() || slug;
    const regionOrigin = targetData.target?.url
      ? splitOriginAndPath(targetData.target.url)?.origin
      : undefined;
    if (!regionOrigin) {
      throw new Error("fromsmash transfer region not found");
    }

    const headers = apiHeaders(host, token);
    const previewResp = await ctx.http.fetch(
      `${regionOrigin}/transfer/${encodeURIComponent(transferId)}/preview?version=07-2020`,
      { headers },
    );
    if (isChallenge(previewResp)) {
      throw blockedError();
    }
    if (previewResp.status === 404 || previewResp.status === 410) {
      throw new Error("fromsmash transfer not found");
    }
    if (previewResp.status === 403) {
      throw new Error("fromsmash transfer is password protected");
    }
    if (previewResp.status < 200 || previewResp.status >= 300) {
      throw new Error(`fromsmash preview returned HTTP ${previewResp.status}`);
    }
    const preview = parseJsonObject<SmashPreviewResponse>(previewResp.text, "fromsmash preview");
    const status = preview.transfer?.status ?? "";
    if (status.toLowerCase() !== "uploaded") {
      throw new Error("fromsmash transfer expired or unavailable");
    }
    const packageName = preview.transfer?.title?.trim() || transferId;

    const links: DecryptedLink[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = cursor
        ? `version=07-2020&limit=${PAGE_LIMIT}&start=${encodeURIComponent(cursor)}`
        : `version=07-2020&limit=${PAGE_LIMIT}`;
      const listResp = await ctx.http.fetch(
        `${regionOrigin}/transfer/${encodeURIComponent(transferId)}/files/preview?${query}`,
        { headers },
      );
      if (isChallenge(listResp)) {
        throw blockedError();
      }
      if (listResp.status < 200 || listResp.status >= 300) {
        throw new Error(`fromsmash files API returned HTTP ${listResp.status}`);
      }
      const listing = parseJsonObject<SmashFilesResponse>(listResp.text, "fromsmash files");
      const files = listing.files ?? [];
      for (const file of files) {
        const downloadUrl = file.download?.trim();
        if (!downloadUrl) {
          continue;
        }
        const rawPath = file.name?.trim() || file.id || "file";
        const segments = rawPath.split("/").filter(Boolean);
        const filename = segments[segments.length - 1] || rawPath;
        links.push({
          url: downloadUrl,
          filename,
          sizeBytes: typeof file.size === "number" && file.size >= 0 ? file.size : undefined,
        });
      }
      const next = listing.next?.trim();
      if (!next || files.length < PAGE_LIMIT) {
        break;
      }
      cursor = next;
    }

    if (links.length === 0) {
      throw new Error("fromsmash transfer has no downloadable files");
    }
    return { packageName, links };
  },
});
