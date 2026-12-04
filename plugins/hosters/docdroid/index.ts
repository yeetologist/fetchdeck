import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?(?:docdroid\\.net|docdroid\\.com|docdro\\.id)/([A-Za-z0-9\\-]+)(?:/[^/?#]+)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED = new Set([
  "api",
  "file",
  "login",
  "register",
  "terms",
  "privacy",
  "about",
  "contact",
  "faq",
  "pricing",
]);

interface DocLink {
  readonly rel?: string;
  readonly uri?: string;
}

interface DocData {
  readonly filename?: string;
  readonly allow_download?: boolean;
  readonly links?: readonly DocLink[];
}

interface DocApiResponse {
  readonly data?: DocData;
}

function parseDocId(url: string): string | null {
  const match = URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const id = match[1];
  if (RESERVED.has(id.toLowerCase())) {
    return null;
  }
  return id;
}

function findDownloadLink(data: DocData | undefined): string | null {
  if (!data?.links || !Array.isArray(data.links)) {
    return null;
  }
  for (const item of data.links) {
    if (item?.rel?.toLowerCase() === "download" && item.uri) {
      return item.uri;
    }
  }
  return null;
}

async function fetchDocInfo(
  ctx: HostContext,
  docId: string,
): Promise<
  { found: false } | { found: true; filename: string; allowDownload: boolean; directUrl?: string }
> {
  const resp = await ctx.http.fetch(`https://www.docdroid.net/api/document/${docId}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status === 403) {
    throw new Error("docdroid document is password protected");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`docdroid api returned HTTP ${resp.status}`);
  }

  const parsed = parseJsonObject<DocApiResponse>(resp.text, "docdroid api");
  const data = parsed.data;
  const filename = data?.filename ? decodeHtmlEntities(data.filename).trim() : `${docId}.pdf`;
  return {
    found: true,
    filename,
    allowDownload: data?.allow_download !== false,
    directUrl: findDownloadLink(data) ?? undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "docdroid",
    name: "DocDroid",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseDocId(url) !== null;
  },

  async checkOnline(ctx, url) {
    const docId = parseDocId(url);
    if (!docId) {
      return { state: "offline" };
    }
    const result = await fetchDocInfo(ctx, docId);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const docId = parseDocId(url);
    if (!docId) {
      throw new Error("invalid docdroid url");
    }
    const result = await fetchDocInfo(ctx, docId);
    if (!result.found) {
      throw new Error("document not found on docdroid");
    }
    if (result.directUrl) {
      return { url: result.directUrl, filename: result.filename };
    }

    const pageResp = await ctx.http.fetch(`https://www.docdroid.net/${docId}`);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("document not found on docdroid");
    }
    if (pageResp.finalUrl.includes("/password")) {
      throw new Error("docdroid document is password protected");
    }

    let downloadUrl: string | null = null;
    const jsonAttr = /json='(\{.*?\})'/i.exec(pageResp.text)?.[1];
    if (jsonAttr) {
      const pageData = parseJsonObject<DocData>(decodeHtmlEntities(jsonAttr), "docdroid page");
      downloadUrl = findDownloadLink(pageData);
    }
    if (!downloadUrl) {
      downloadUrl =
        /(https?:\/\/[^/"']+\/file\/download\/[^"']+)/i.exec(pageResp.text)?.[1] ?? null;
    }
    if (!downloadUrl) {
      if (!result.allowDownload) {
        throw new Error("docdroid document is not downloadable");
      }
      throw new Error("docdroid download url not found");
    }
    return {
      url: decodeHtmlEntities(downloadUrl),
      filename: result.filename,
    };
  },
});
