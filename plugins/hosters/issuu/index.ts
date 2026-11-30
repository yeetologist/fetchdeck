import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const DOC_URL_PATTERN =
  "^https?://(?:www\\.)?issuu\\.com/([a-z0-9_.-]+)/docs/([a-z0-9_.-]+)(?:[/?#].*)?$";
const DOC_URL_RE = new RegExp(DOC_URL_PATTERN, "i");

interface OembedResponse {
  readonly title?: string;
}

interface DownloadResponse {
  readonly url?: string;
  readonly message?: string;
  readonly code?: number;
}

function parseDocUrl(url: string): { username: string; slug: string } | null {
  const match = DOC_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  return { username: match[1], slug: match[2] };
}

export default defineHosterPlugin({
  manifest: {
    id: "issuu",
    name: "Issuu",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [DOC_URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return parseDocUrl(url) !== null;
  },

  async checkOnline(ctx, url) {
    const parsed = parseDocUrl(url);
    if (!parsed) {
      throw new Error("invalid issuu url");
    }
    const resp = await ctx.http.fetch(
      `https://issuu.com/oembed?format=json&url=${encodeURIComponent(url)}`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 501) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`issuu oembed returned HTTP ${resp.status}`);
    }
    const data = parseJsonObject<OembedResponse>(resp.text, "issuu oembed");
    const title = data.title?.trim() || parsed.slug;
    return {
      state: "online",
      filename: `${title}.pdf`,
    };
  },

  async resolveDownload(ctx, url) {
    const parsed = parseDocUrl(url);
    if (!parsed) {
      throw new Error("invalid issuu url");
    }
    const info = await this.checkOnline(ctx, url);
    if (info.state === "offline") {
      throw new Error("document not found");
    }

    const dlResp = await ctx.http.fetch(
      `https://issuu.com/call/document-page/document-download/${parsed.username}/${parsed.slug}`,
    );
    if (isChallenge(dlResp)) {
      throw blockedError();
    }
    if (dlResp.status === 403) {
      throw new Error("document PDF download is disabled by publisher");
    }
    if (dlResp.status === 404) {
      throw new Error("document not found");
    }
    if (dlResp.status < 200 || dlResp.status >= 300) {
      throw new Error(`issuu download returned HTTP ${dlResp.status}`);
    }

    const data = parseJsonObject<DownloadResponse>(dlResp.text, "issuu download");
    if (data.message === "Download limit reached" || data.code === 15) {
      throw new Error("issuu download limit reached");
    }
    if (data.message === "Document access denied") {
      throw new Error("document is not downloadable");
    }
    if (!data.url) {
      throw new Error("issuu download response missing url");
    }

    await ctx.wait(3);

    return {
      url: data.url,
      filename: info.filename,
    };
  },
});
