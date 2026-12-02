import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?kika\\.de/.*/videos/(?:filme/)?([a-z0-9-]+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://www.kika.de/_next-api/proxy/v1/videos/";

interface Asset {
  readonly type?: string;
  readonly url?: string;
  readonly frameHeight?: number;
  readonly fileName?: string;
  readonly fileSize?: number;
}

function cleanTitle(raw: string): string {
  return decodeHtmlEntities(
    raw
      .trim()
      .replace(/\s*\(Hörfassung\)\s*/gi, "")
      .replace(/\s*\| KiKA/gi, "")
      .replace(/^\s*Filme:\s*/i, ""),
  ).trim();
}

export default defineDecrypterPlugin({
  manifest: {
    id: "kika",
    name: "KiKA",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const slug = URL_RE.exec(url)?.[1];
    if (!slug) {
      throw new Error("invalid kika url");
    }
    const meta = await ctx.http.fetch(`${API}${slug}`);
    if (isChallenge(meta)) {
      throw blockedError();
    }
    if (meta.status === 404) {
      throw new Error("kika video not found");
    }
    const externalId = String(
      parseJsonObject<{ externalId?: string }>(meta.text, "kika video").externalId ?? "",
    );
    // ARD mirrors go to the ard decrypter.
    if (externalId.startsWith("ard-")) {
      return [
        `https://www.ardmediathek.de/video/dummy-series/dummy-title-url/ard/${externalId.slice(4)}`,
      ];
    }
    // shortcut: ZDF-mirrored titles are crawled from kika directly instead of a ZDF search.
    const page = await ctx.http.fetch(url);
    if (page.status === 404) {
      throw new Error("kika video not found");
    }
    const rawTitle = /<title>([^<]+)<\/title>/.exec(page.text)?.[1];
    const title = rawTitle ? cleanTitle(rawTitle) : slug;
    const assetsResp = await ctx.http.fetch(`${API}${slug}/assets`);
    const data = parseJsonObject<{ webvttUrl?: string; assets?: Asset[] }>(
      assetsResp.text,
      "kika assets",
    );
    const uuid = /([a-f0-9]{8}-[a-f0-9-]+)/.exec(externalId)?.[1];
    const links: DecryptedLink[] = [];
    if (data.webvttUrl) {
      links.push({ url: data.webvttUrl, filename: `${title}.vtt` });
    }
    for (const a of data.assets ?? []) {
      if (a.type?.toLowerCase() !== "progressive" || !a.url) {
        continue;
      }
      let filename = a.fileName;
      if (filename && uuid && filename.includes(uuid)) {
        filename = `${title}${a.frameHeight ? `-${a.frameHeight}p` : ""}.mp4`;
      }
      links.push({
        url: a.url,
        filename,
        sizeBytes: a.fileSize && a.fileSize > 0 ? a.fileSize : undefined,
      });
    }
    if (links.length === 0) {
      throw new Error("kika video has no progressive streams");
    }
    return { packageName: title, links };
  },
});
