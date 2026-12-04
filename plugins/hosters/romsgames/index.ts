import {
  collectFormFields,
  decodeHtmlEntities,
  encodeFormBody,
  parseHumanSize,
  parseJsonObject,
  resolveRelativeUrl,
} from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?romsgames\\.net/(?:download/)?([a-z0-9\\-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const RESERVED_SLUGS = new Set(["roms", "emulators", "search", "disclaimer", "privacy", "contact"]);

interface RomsGamesPage {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly html: string;
  readonly finalUrl: string;
}

interface DownloadApiResponse {
  readonly downloadUrl?: string;
}

function extractJsonField(html: string, key: string): string | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "i");
  const match = re.exec(html);
  return match ? decodeHtmlEntities(match[1]).trim() : undefined;
}

async function fetchRomsGamesPage(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; page: RomsGamesPage }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid romsgames url");
  }
  const slug = match[1];
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    /class="listh1"|>\s*No Rom or Emulator found for uri/i.test(resp.text)
  ) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`romsgames returned HTTP ${resp.status}`);
  }

  const title = extractJsonField(resp.text, "name");
  const fileSize = extractJsonField(resp.text, "fileSize");
  const schemaType = extractJsonField(resp.text, "@type");
  if (!title && !fileSize && !schemaType) {
    return { found: false };
  }

  const baseName = title || slug;
  const filename = baseName.toLowerCase().endsWith(".zip") ? baseName : `${baseName}.zip`;
  return {
    found: true,
    page: {
      filename,
      sizeBytes: parseHumanSize(fileSize),
      html: resp.text,
      finalUrl: resp.finalUrl || url,
    },
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "romsgames",
    name: "RomsGames",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    const match = URL_RE.exec(url);
    return match !== null && !RESERVED_SLUGS.has(match[1].toLowerCase());
  },

  async checkOnline(ctx, url) {
    const result = await fetchRomsGamesPage(ctx, url);
    if (!result.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: result.page.filename,
      sizeBytes: result.page.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const result = await fetchRomsGamesPage(ctx, url);
    if (!result.found) {
      throw new Error("rom not found on romsgames");
    }
    const { html, finalUrl, filename } = result.page;
    const mediaId = /dlid="(\d+)"/i.exec(html)?.[1] ?? /data-media-id="(\d+)"/i.exec(html)?.[1];
    const formEl = ctx.html.select(html, "form#download-form")[0];
    if (!mediaId || !formEl) {
      throw new Error("romsgames download form not found");
    }

    const fields = collectFormFields(ctx, formEl.html);
    fields.set("mediaId", mediaId);
    let rawAction = formEl.attrs.action ? decodeHtmlEntities(formEl.attrs.action) : finalUrl;
    if (rawAction.endsWith("/")) {
      rawAction = `${rawAction}?download`;
    }
    const actionUrl = resolveRelativeUrl(finalUrl, rawAction) ?? finalUrl;

    const apiResp = await ctx.http.fetch(actionUrl, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: finalUrl,
      },
      body: encodeFormBody(fields),
    });
    if (isChallenge(apiResp)) {
      throw blockedError();
    }
    if (apiResp.status < 200 || apiResp.status >= 300) {
      throw new Error(`romsgames download api returned HTTP ${apiResp.status}`);
    }

    const data = parseJsonObject<DownloadApiResponse>(apiResp.text, "romsgames download");
    if (!data.downloadUrl) {
      throw new Error("romsgames did not return downloadUrl");
    }

    return {
      url: data.downloadUrl,
      filename,
    };
  },
});
