import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?bestfile\\.io/(?:[a-z]{2}/)?([A-Za-z0-9]+)/file(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface CreateDownloadResponse {
  readonly download_link?: string;
  readonly error?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function extractFilename(html: string, fallback: string): string {
  const raw = /class=["']filebox-title[^"']*["'][^>]*>([^<]+)</i.exec(html)?.[1];
  return raw ? decodeHtmlEntities(raw).trim() || fallback : fallback;
}

function extractSize(html: string): number | undefined {
  const raw = /File size(?:\s*:)?\s*<\/strong>\s*([^<]+)</i.exec(html)?.[1];
  return parseHumanSize(raw);
}

export default defineHosterPlugin({
  manifest: {
    id: "bestfile",
    name: "BestFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid bestfile url");
    }

    const resp = await ctx.http.fetch(`https://bestfile.io/${fid}/file`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`bestfile returned HTTP ${resp.status}`);
    }

    return {
      state: "online",
      filename: extractFilename(resp.text, fid),
      sizeBytes: extractSize(resp.text),
    };
  },

  async resolveDownload(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid bestfile url");
    }

    const pageUrl = `https://bestfile.io/${fid}/file`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("file not found on bestfile");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`bestfile returned HTTP ${pageResp.status}`);
    }

    const filename = extractFilename(pageResp.text, fid);
    const csrfToken =
      ctx.html.select(pageResp.text, 'meta[name="csrf-token"]')[0]?.attrs.content?.trim() ??
      /name=["']csrf-token["']\s+content=["']([^"']+)["']/i.exec(pageResp.text)?.[1];
    if (!csrfToken) {
      throw new Error("bestfile csrf token not found");
    }

    const finalUrl = pageResp.finalUrl || pageUrl;
    const createResp = await ctx.http.fetch(`https://bestfile.io/${fid}/download/create`, {
      method: "POST",
      headers: {
        Origin: "https://bestfile.io",
        Referer: finalUrl,
        "X-Csrf-Token": csrfToken,
        "X-Requested-With": "XMLHttpRequest",
      },
      body: "",
    });
    if (isChallenge(createResp)) {
      throw blockedError();
    }
    if (createResp.status < 200 || createResp.status >= 300) {
      throw new Error(`bestfile download/create returned HTTP ${createResp.status}`);
    }

    const parsed = parseJsonObject<CreateDownloadResponse>(
      createResp.text,
      "bestfile download/create",
    );
    const link = parsed.download_link?.trim();
    if (!link || !/^https?:\/\//i.test(link)) {
      throw new Error(
        parsed.error ? `bestfile: ${parsed.error}` : "bestfile download link not found",
      );
    }

    return {
      url: link,
      filename,
      headers: { Referer: finalUrl },
    };
  },
});
