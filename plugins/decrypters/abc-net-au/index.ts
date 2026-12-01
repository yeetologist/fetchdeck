import { decodeHtmlEntities, extractLinks } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_URL_RE = /^https?:\/\/(?:www\.)?abc\.net\.au\/.+$/i;
const AUDIO_EXT: Readonly<Record<string, string>> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/flac": "flac",
};

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberField(source: JsonObject | undefined, key: string): number | undefined {
  const value = source?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function objects(source: JsonObject | undefined, key: string): JsonObject[] {
  const value = source?.[key];
  return Array.isArray(value) ? value.filter(isObject) : [];
}

/** Every nested object where `predicate` holds, in page order. */
function collectMaps(
  value: unknown,
  predicate: (map: JsonObject) => boolean,
  out: JsonObject[],
): void {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectMaps(entry, predicate, out);
    }
    return;
  }
  if (!isObject(value)) {
    return;
  }
  if (predicate(value)) {
    out.push(value);
    return;
  }
  for (const entry of Object.values(value)) {
    collectMaps(entry, predicate, out);
  }
}

interface Decrypted {
  readonly url: string;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function audioLinks(maps: readonly JsonObject[], seen: Set<string>): Decrypted[] {
  const out: Decrypted[] = [];
  for (const map of maps) {
    const id = stringField(map, "id");
    const title = stringField(map, "title")?.trim();
    if (!id || !title || !seen.add(id)) {
      continue;
    }
    const renditions = objects(map, "renditions");
    for (const rendition of renditions) {
      const url = stringField(rendition, "url");
      if (!url) {
        continue;
      }
      const ext = AUDIO_EXT[stringField(rendition, "MIMEType") ?? ""] ?? "mp3";
      out.push({
        url,
        filename:
          renditions.length === 1
            ? `${title}.${ext}`
            : `${title}${numberField(rendition, "bitrate") ?? ""}b.${ext}`,
        sizeBytes: numberField(rendition, "fileSize"),
      });
    }
  }
  return out;
}

function videoLinks(maps: readonly JsonObject[], seen: Set<string>): Decrypted[] {
  const out: Decrypted[] = [];
  for (const map of maps) {
    const props = isObject(map.props) ? map.props : undefined;
    const document = isObject(props?.document) ? props.document : undefined;
    const id = stringField(document, "id");
    const title = stringField(document, "title");
    if (!document || !id || !title || !seen.add(id)) {
      continue;
    }
    const media = isObject(document.media) ? document.media : undefined;
    const video = isObject(media?.video) ? media.video : undefined;
    const renditions = isObject(video?.renditions) ? video.renditions : undefined;
    // Only one quality is kept, so pick the tallest progressive MP4 rendition.
    const best = objects(renditions, "files")
      .filter((file) => stringField(file, "MIMEType") === "video/mp4")
      .sort((a, b) => (numberField(b, "height") ?? 0) - (numberField(a, "height") ?? 0))[0];
    const url = stringField(best, "url");
    if (!best || !url) {
      continue;
    }
    out.push({
      url,
      filename: `${title}${numberField(best, "height") ?? ""}p.mp4`,
      sizeBytes: numberField(best, "size"),
    });
  }
  return out;
}

/** Links inside the story body that point at other sites (embedded clips). */
function inlineLinks(page: string): string[] {
  const out: string[] = [];
  for (const match of page.matchAll(
    /<div class="inline-content (?:interactive )?(?:full|left|right)">([\s\S]*?)<\/div>/g,
  )) {
    out.push(...extractLinks(match[1]));
  }
  return out;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "abc-net-au",
    name: "ABC News (Australia)",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?abc\\.net\\.au/.+$"],
  },

  canHandle(url: string): boolean {
    return PAGE_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`abc.net.au returned HTTP ${resp.status}`);
    }

    const seen = new Set<string>();
    let links: Decrypted[] = [];
    let singleTitle: string | undefined;
    const nextData = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(resp.text)?.[1];
    if (nextData) {
      let state: unknown;
      try {
        state = JSON.parse(nextData);
      } catch {
        state = undefined;
      }
      const audioMaps: JsonObject[] = [];
      collectMaps(
        state,
        (map) =>
          /^audio(segment|episode)$/i.test(stringField(map, "docType") ?? "") && "duration" in map,
        audioMaps,
      );
      const videoMaps: JsonObject[] = [];
      collectMaps(
        state,
        (map) =>
          /^embed$/i.test(stringField(map, "type") ?? "") &&
          /^video$/i.test(stringField(map, "key") ?? ""),
        videoMaps,
      );
      links = [...audioLinks(audioMaps, seen), ...videoLinks(videoMaps, seen)];
      if (seen.size === 1) {
        singleTitle = links[0]?.filename?.replace(/\.[a-z0-9]+$/, "").replace(/\d+p$/, "");
      }
    }
    links.push(...inlineLinks(resp.text).map((link) => ({ url: link })));

    if (links.length === 0) {
      throw new Error("no media found on this page");
    }

    const heading = /<h1>([^<]*)<\/h1>/i.exec(resp.text)?.[1];
    const packageName = singleTitle ?? (heading ? decodeHtmlEntities(heading).trim() : undefined);
    return { packageName, links };
  },
});
