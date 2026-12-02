import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const SHOW_URL = "https://vk.ru/al_video.php?act=show";
const VIDEO_URL_RE =
  /^https?:\/\/(?:[\w-]+\.)?(?:vk\.(?:com|ru)|vkontakte\.(?:com|ru)|vkvideo\.ru)\/(?:.*?(?:z=|video_ext\.php\?oid=)(-?\d+)(?:_|&(?:amp;)?id=)(\d+)|(?:video|clip)(-?\d+)_(\d+))/i;
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|]+/g;
const QUALITY_FIELDS: readonly (readonly [string, string])[] = [
  ["url2160", "cache2160"],
  ["url1440", "cache1440"],
  ["url1080", "cache1080"],
  ["url720", "cache720"],
  ["url480", "cache480"],
  ["url360", "cache360"],
  ["url240", "cache240"],
  ["url144", "cache144"],
];

interface VideoEntry extends Readonly<Record<string, unknown>> {
  readonly vid?: number | string;
  readonly hd?: number | string;
  readonly md_title?: string;
  readonly md_author?: string;
  readonly hls?: string;
}

function videoIds(url: string): { readonly oid: string; readonly id: string } | null {
  const match = VIDEO_URL_RE.exec(url);
  if (!match) {
    return null;
  }
  const oid = match[1] ?? match[3];
  const id = match[2] ?? match[4];
  return oid && id ? { oid, id } : null;
}

/** The player JSON is nested at an arbitrary depth; the video entry carries `vid` and `hd`. */
function findVideoEntry(node: unknown, contentId: string, depth = 0): VideoEntry | null {
  if (depth > 12 || node === null || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findVideoEntry(item, contentId, depth + 1);
      if (found) {
        return found;
      }
    }
    return null;
  }
  const entry = node as VideoEntry;
  if (String(entry.vid ?? "") === contentId && entry.hd !== undefined) {
    return entry;
  }
  for (const value of Object.values(entry)) {
    const found = findVideoEntry(value, contentId, depth + 1);
    if (found) {
      return found;
    }
  }
  return null;
}

function parsePlayerJson(text: string, contentId: string): VideoEntry | null {
  const trimmed = text.trim().replace(/^<!--/, "").replace(/-->$/, "");
  const start = trimmed.indexOf("{");
  if (start === -1) {
    return null;
  }
  const json = parseJsonObject<Record<string, unknown>>(trimmed.slice(start), "vk player");
  return findVideoEntry(json, contentId);
}

async function fetchVideo(ctx: HostContext, oid: string, id: string): Promise<VideoEntry | null> {
  const body = [
    "act=show",
    "al=1",
    "autoplay=1",
    "claim=",
    "force_no_repeat=true",
    "is_video_page=true",
    "list=",
    "module=public",
    `video=${oid}_${id}`,
  ].join("&");
  const resp = await ctx.http.fetch(SHOW_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://vk.ru",
      Referer: `https://vk.ru/video${oid}_${id}`,
    },
    body,
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`vk returned HTTP ${resp.status}`);
  }
  return parsePlayerJson(resp.text, id);
}

function filenameFor(entry: VideoEntry, oid: string, id: string): string {
  const clean = (value: string | undefined) =>
    decodeHtmlEntities(value ?? "")
      .replace(ILLEGAL_FILENAME_CHARS, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60)
      .trim();
  const title = clean(entry.md_title);
  const author = clean(entry.md_author);
  if (title.length === 0) {
    return `video${oid}_${id}`;
  }
  const parts = [author, title, `${oid}_${id}`].filter((part) => part.length > 0);
  return parts.join("_");
}

/** Best progressive MP4 first, then the HLS master. */
function streamUrl(entry: VideoEntry): string | undefined {
  for (const [urlField, cacheField] of QUALITY_FIELDS) {
    const url = entry[urlField] ?? entry[cacheField];
    if (typeof url === "string" && url.length > 0) {
      return url;
    }
  }
  return typeof entry.hls === "string" && entry.hls.length > 0 ? entry.hls : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "vkontakte",
    name: "VK",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:[\\w-]+\\.)?(?:vk\\.(?:com|ru)|vkontakte\\.(?:com|ru)|vkvideo\\.ru)/(?:.*(?:z=|video_ext\\.php\\?oid=)(?:-?\\d+)(?:_|&(?:amp;)?id=)(?:\\d+)|(?:video|clip)-?\\d+_\\d+).*$",
    ],
  },

  canHandle(url: string): boolean {
    return videoIds(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const ids = videoIds(url);
    if (!ids) {
      throw new Error("invalid vk video url");
    }
    const entry = await fetchVideo(ctx, ids.oid, ids.id);
    if (!entry) {
      throw new Error("vk video not found or not publicly available");
    }
    const mediaUrl = streamUrl(entry);
    if (!mediaUrl) {
      throw new Error("vk video has no downloadable stream");
    }
    // shortcut: one best progressive stream per video (HLS master when no progressive exists);
    // add the per-quality list when the core grows quality selection.
    return {
      packageName: `${ids.oid}_${ids.id}`,
      links: [
        {
          url: mediaUrl,
          filename: `${filenameFor(entry, ids.oid, ids.id)}.mp4`,
        },
      ],
    };
  },
});
