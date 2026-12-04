import { decodeHtmlEntities, parseHumanSize, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?easyupload\\.us/([A-Za-z0-9]{10,})/(?:file|preview)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface CreateDownloadResponse {
  readonly type?: string;
  readonly download_link?: string;
  readonly error?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function extractFilename(html: string, fallback: string): string {
  const raw = /class=["']filebox-title[^"']*["'][^>]*>\s*([^<]+?)\s*</i.exec(html)?.[1];
  return raw ? decodeHtmlEntities(raw).trim() || fallback : fallback;
}

function extractSize(html: string): number | undefined {
  const raw = /File size\s*(?::\s*)?<\/strong>\s*([^<]*?)\s*</i.exec(html)?.[1];
  return parseHumanSize(raw);
}

export default defineHosterPlugin({
  manifest: {
    id: "easyupload-us",
    name: "EasyUpload.us",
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
      throw new Error("invalid easyupload-us url");
    }

    const resp = await ctx.http.fetch(`https://easyupload.us/${fid}/file`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`easyupload-us returned HTTP ${resp.status}`);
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
      throw new Error("invalid easyupload-us url");
    }

    const pageUrl = `https://easyupload.us/${fid}/file`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("file not found on easyupload-us");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`easyupload-us returned HTTP ${pageResp.status}`);
    }

    const filename = extractFilename(pageResp.text, fid);
    const finalUrl = pageResp.finalUrl || pageUrl;

    const existingLink =
      ctx.html.select(pageResp.text, "a.download-link[href]")[0]?.attrs.href?.trim() ??
      /class=["']download-link["'][^>]*href=["'](https?:\/\/[^"']+)["']/i.exec(pageResp.text)?.[1];
    if (existingLink && /^https?:\/\//i.test(existingLink)) {
      return {
        url: decodeHtmlEntities(existingLink),
        filename,
        headers: { Referer: finalUrl },
      };
    }

    const csrfToken =
      ctx.html.select(pageResp.text, 'meta[name="csrf-token"]')[0]?.attrs.content?.trim() ??
      /csrf-token["']\s*content\s*=\s*["']([^"']+)["']/i.exec(pageResp.text)?.[1];
    if (!csrfToken) {
      throw new Error("easyupload-us csrf token not found");
    }

    const counterWait = /class=["'][^"']*counter-number[^"']*["'][^>]*>\s*(\d+)\s*</i.exec(
      pageResp.text,
    )?.[1];
    const waitSeconds = counterWait
      ? Math.min(60, Math.max(1, Number.parseInt(counterWait, 10)))
      : 5;
    await ctx.wait(waitSeconds);

    const createResp = await ctx.http.fetch(`https://easyupload.us/${fid}/download/create`, {
      method: "POST",
      headers: {
        Origin: "https://easyupload.us",
        Referer: finalUrl,
        "X-CSRF-TOKEN": csrfToken,
        "X-Requested-With": "XMLHttpRequest",
      },
      body: "",
    });
    if (isChallenge(createResp)) {
      throw blockedError();
    }
    if (createResp.status < 200 || createResp.status >= 300) {
      throw new Error(`easyupload-us download/create returned HTTP ${createResp.status}`);
    }

    const parsed = parseJsonObject<CreateDownloadResponse>(
      createResp.text,
      "easyupload-us download/create",
    );
    const link = parsed.download_link?.trim();
    if ((parsed.type && parsed.type !== "success") || !link || !/^https?:\/\//i.test(link)) {
      throw new Error(
        parsed.error ? `easyupload-us: ${parsed.error}` : "easyupload-us download link not found",
      );
    }

    return {
      url: link,
      filename,
      headers: { Referer: finalUrl },
    };
  },
});
