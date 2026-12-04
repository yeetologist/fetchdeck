import { headerValue, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?subsource\\.net/subtitle/([\\w-]+)/([\\w-]+)/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.subsource.net";
const API_HEADERS = {
  Origin: "https://subsource.net",
  Referer: "https://subsource.net/",
};

interface SubtitleResponse {
  readonly subtitle?: {
    readonly size?: number | null;
    readonly download_token?: string;
  };
}

function parseDispositionFilename(header: string | undefined): string | undefined {
  if (!header) {
    return undefined;
  }
  const star = /filename\*=(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim().replace(/^["']|["']$/g, ""));
    } catch {
      return star.trim();
    }
  }
  const plain = /filename=["']?([^"';\r\n]+)["']?/i.exec(header)?.[1];
  return plain?.trim();
}

async function probeSubtitle(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const [, titleSlug, languageSlug, subtitleId] = match;
  const resp = await ctx.http.fetch(
    `${API_BASE}/v1/subtitle/${titleSlug}/${languageSlug}/${subtitleId}`,
    { headers: API_HEADERS },
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { offline: true as const };
  }
  if (resp.status === 429) {
    throw new Error("subsource.net rate limited (HTTP 429)");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`subsource.net API returned HTTP ${resp.status}`);
  }

  const parsed = parseJsonObject<SubtitleResponse>(resp.text, "subsource subtitle");
  const token = parsed.subtitle?.download_token;
  if (!token) {
    throw new Error("subsource.net download_token missing");
  }

  const downloadUrl = `${API_BASE}/v1/subtitle/download/${token}`;
  let sizeBytes =
    typeof parsed.subtitle?.size === "number" && parsed.subtitle.size > 0
      ? parsed.subtitle.size
      : undefined;
  let filename = `${titleSlug}-${subtitleId}.zip`;

  const head = await ctx.http.fetch(downloadUrl, { method: "HEAD", headers: API_HEADERS });
  if (!isChallenge(head) && head.status >= 200 && head.status < 300) {
    const dispName = parseDispositionFilename(headerValue(head.headers, "content-disposition"));
    if (dispName) {
      filename = dispName;
    }
    if (sizeBytes === undefined) {
      const rawLen = headerValue(head.headers, "content-length");
      const len = rawLen ? Number.parseInt(rawLen, 10) : Number.NaN;
      if (Number.isFinite(len) && len > 0) {
        sizeBytes = len;
      }
    }
  }

  return {
    offline: false as const,
    downloadUrl,
    filename,
    sizeBytes,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "subsource",
    name: "SubSource",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeSubtitle(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeSubtitle(ctx, url);
    if (probed.offline) {
      throw new Error("subsource.net subtitle not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
      headers: API_HEADERS,
    };
  },
});
