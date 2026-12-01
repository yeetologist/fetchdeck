import { decodeHtmlEntities, headerValue } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?jizzbunker\\.com/(?:[a-z]{2}/)?(\\d+)/([a-z0-9-]+)\\.html(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractBestMp4(html: string): string | undefined {
  const sourcesJson = /sources[\t\n\r ]*:[\t\n\r ]*(\[[\s\S]*?\])/.exec(html)?.[1];
  if (sourcesJson) {
    try {
      const items: unknown = JSON.parse(sourcesJson);
      if (Array.isArray(items)) {
        let bestUrl: string | undefined;
        let bestQuality = 0;
        for (const item of items) {
          if (!item || typeof item !== "object") {
            continue;
          }
          const rec = item as { readonly file?: unknown; readonly label?: unknown };
          if (typeof rec.file !== "string" || rec.file.includes(".m3u8")) {
            continue;
          }
          let q = 0;
          if (typeof rec.label === "number") {
            q = rec.label;
          } else if (typeof rec.label === "string") {
            const m = /(\d+)p?/i.exec(rec.label);
            q = m ? Number.parseInt(m[1], 10) : 0;
          }
          if (q > bestQuality) {
            bestQuality = q;
            bestUrl = rec.file;
          }
        }
        if (bestUrl) {
          return bestUrl;
        }
      }
    } catch {
      // Fallback to regex extraction below.
    }
  }

  return (
    /<source\s+src="(https?:\/\/[^"<>]+)"\s+type=(?:"|')video\/(?:mp4|flv)(?:"|')/i.exec(
      html,
    )?.[1] ??
    /property="og:video"\s+content="(https?:\/\/[^"<>]+)"/i.exec(html)?.[1] ??
    /sources\.push\(\{type:'video\/mp4',src:'(http[^<>'"]+)/i.exec(html)?.[1]
  );
}

async function probeVideo(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const fid = match[1];
  const slug = match[2];

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || !resp.finalUrl.includes(fid)) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`jizzbunker.com returned HTTP ${resp.status}`);
  }

  const rawLink = extractBestMp4(resp.text);
  if (!rawLink) {
    throw new Error("jizzbunker.com video source not found");
  }
  const downloadUrl = decodeHtmlEntities(rawLink).trim();
  const baseName = decodeHtmlEntities(slug.replace(/-/g, " ").trim());
  const filename = baseName.toLowerCase().endsWith(".mp4") ? baseName : `${baseName}.mp4`;

  return {
    offline: false as const,
    downloadUrl,
    filename,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "jizzbunker",
    name: "JizzBunker",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeVideo(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    const head = await ctx.http.fetch(probed.downloadUrl, { method: "HEAD" });
    if (isChallenge(head)) {
      throw blockedError();
    }
    const rawSize = headerValue(head.headers, "content-length");
    const sizeBytes = rawSize ? Number.parseInt(rawSize, 10) : Number.NaN;
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeVideo(ctx, url);
    if (probed.offline) {
      throw new Error("jizzbunker.com video not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
    };
  },
});
