import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const EMBED_RE = /^https?:\/\/[^/]+\/embedJS\/([a-z0-9]+)/i;
const PAGE_RE = /^https?:\/\/(?:www\.)?rumble\.com\/[^/?#]+\.html/i;

interface Quality {
  readonly url: string;
  readonly height: number;
  readonly sizeBytes: number;
}

interface RumbleRoot {
  readonly title?: string;
  readonly pubDate?: string;
  readonly author?: { readonly name?: string };
  readonly ua?: Record<string, unknown>;
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function collectQualities(value: unknown, out: Quality[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectQualities(item, out);
    }
    return;
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.url === "string" && obj.url.length > 0) {
    const meta = (obj.meta ?? {}) as Record<string, unknown>;
    out.push({
      url: obj.url,
      height: asNumber(meta.h),
      sizeBytes: asNumber(meta.size),
    });
    return;
  }
  for (const child of Object.values(obj)) {
    collectQualities(child, out);
  }
}

function bestOf(value: unknown): Quality | null {
  const qualities: Quality[] = [];
  collectQualities(value, qualities);
  qualities.sort((a, b) => b.sizeBytes - a.sizeBytes || b.height - a.height);
  return qualities[0] ?? null;
}

async function videoIdFromPage(ctx: HostContext, url: string): Promise<string> {
  const resp = await ctx.http.fetch(url);
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("rumble video not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rumble page returned HTTP ${resp.status}`);
  }
  const match = /"video"\s*:\s*"([a-z0-9]+)"/i.exec(resp.text);
  if (!match) {
    throw new Error("rumble page has no video id");
  }
  return match[1];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "rumble",
    name: "Rumble",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?rumble\\.com/(?:[^/?#]+\\.html|embedJS/[a-z0-9]+)"],
  },

  canHandle(url: string): boolean {
    return EMBED_RE.test(url) || PAGE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const embed = EMBED_RE.exec(url);
    const videoId = embed ? embed[1] : await videoIdFromPage(ctx, url);

    const api = `https://rumble.com/embedJS/u3/?request=video&ver=2&v=${videoId}&ext=%7B%22ad_count%22%3Anull%7D&ad_wt=0`;
    const resp = await ctx.http.fetch(api);
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("rumble video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`rumble embedjs returned HTTP ${resp.status}`);
    }
    const root = parseJsonObject<RumbleRoot>(resp.text, "rumble");

    const title = decodeHtmlEntities(root.title ?? "").trim() || videoId;
    const uploader = decodeHtmlEntities(root.author?.name ?? "").trim();
    const date = /^(\d{4}-\d{2}-\d{2})/.exec(root.pubDate ?? "")?.[1] ?? "";
    let base = uploader ? `${uploader} - ${title}` : title;
    if (date) {
      base = `${date}_${base}`;
    }

    const ua = root.ua ?? {};
    const best = bestOf(ua.mp4) ?? bestOf(ua.webm) ?? bestOf(ua.hls) ?? bestOf(ua.tar);
    if (!best) {
      throw new Error("rumble video has no downloadable stream");
    }
    // shortcut: only the best progressive rendition is returned.
    return {
      packageName: base,
      links: [
        {
          url: best.url,
          filename: `${base}_${best.height || "src"}.mp4`,
          sizeBytes: best.sizeBytes || undefined,
        },
      ],
    };
  },
});
