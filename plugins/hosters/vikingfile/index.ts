import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const HOSTS = "(?:vikingfile\\.com|vikingf1le\\.us\\.to|vik1ngfile\\.site)";
const URL_PATTERN = `^https?://(?:www\\.)?${HOSTS}/f/([A-Za-z0-9]{10})(?:[/?#].*)?$`;
const URL_RE = new RegExp(URL_PATTERN, "i");

interface VikingCheckItem {
  readonly exist?: boolean;
  readonly name?: string;
  readonly size?: number;
}

interface VikingDownloadResponse {
  readonly link?: string;
  readonly error?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

export default defineHosterPlugin({
  manifest: {
    id: "vikingfile",
    name: "VikingFile",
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
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch("https://vikingfile.com/api/check-file", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `hash[]=${encodeURIComponent(fid)}`,
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`vikingfile check-file returned HTTP ${resp.status}`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(resp.text);
    } catch {
      throw new Error("vikingfile check-file returned invalid JSON");
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { state: "offline" };
    }
    const item = parsed[0] as VikingCheckItem;
    if (item.exist !== true) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: typeof item.name === "string" && item.name.trim() ? item.name.trim() : fid,
      sizeBytes:
        typeof item.size === "number" && Number.isFinite(item.size) ? item.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid vikingfile url");
    }

    const pageUrl = `https://vikingfile.com/f/${fid}`;
    const pageResp = await ctx.http.fetch(pageUrl);
    if (isChallenge(pageResp)) {
      throw blockedError();
    }
    if (pageResp.status === 404 || pageResp.status === 410) {
      throw new Error("file not found on vikingfile");
    }
    if (pageResp.status < 200 || pageResp.status >= 300) {
      throw new Error(`vikingfile returned HTTP ${pageResp.status}`);
    }

    const finalUrl = pageResp.finalUrl || pageUrl;
    const rawName = /id=["']filename["'][^>]*>([^<]+)</i.exec(pageResp.text)?.[1];
    const filename = rawName ? decodeHtmlEntities(rawName).trim() : fid;

    const siteKey =
      /sitekey\s*:\s*['"]([^'"]+)['"]/i.exec(pageResp.text)?.[1] ??
      ctx.html
        .select(pageResp.text, ".cf-turnstile[data-sitekey]")[0]
        ?.attrs["data-sitekey"]?.trim();
    if (!siteKey) {
      throw new Error("vikingfile turnstile sitekey not found");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey,
      pageUrl: finalUrl,
    });

    const postResp = await ctx.http.fetch(finalUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: finalUrl,
      },
      body: `cf-turnstile-response=${encodeURIComponent(token)}`,
    });
    if (isChallenge(postResp)) {
      throw blockedError();
    }
    if (postResp.status < 200 || postResp.status >= 300) {
      throw new Error(`vikingfile download request returned HTTP ${postResp.status}`);
    }

    const data = parseJsonObject<VikingDownloadResponse>(postResp.text, "vikingfile download");
    if (typeof data.link !== "string" || !/^https?:\/\//i.test(data.link)) {
      throw new Error(
        data.error ? `vikingfile: ${data.error}` : "vikingfile download url not found",
      );
    }
    return {
      url: data.link,
      filename,
      headers: { Referer: finalUrl },
    };
  },
});
