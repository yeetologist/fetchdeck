import { parseJsonObject, splitOriginAndPath } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE =
  /^https?:\/\/(?:www\.)?bilibili\.com\/video\/(?:av(\d+)|BV([0-9A-Za-z]+))\/?(?:\?(.*))?$/i;
const PLAY_URL = "https://api.bilibili.com/x/player/playurl";
const REFERER = "https://www.bilibili.com/";

type JsonObject = Record<string, unknown>;

interface Page {
  readonly cid: string;
  readonly page?: number;
  readonly part?: string;
}

interface DownloadPiece {
  readonly order?: number;
  readonly url: string;
  readonly size?: number;
}

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function num(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function nested(value: unknown, ...keys: readonly (string | number)[]): unknown {
  let current = value;
  for (const key of keys) {
    if (typeof key === "number") {
      current = Array.isArray(current) ? current[key] : undefined;
    } else {
      current = isObject(current) ? current[key] : undefined;
    }
  }
  return current;
}

function initialState(page: string): JsonObject | null {
  const raw = /window\.__INITIAL_STATE__=(\{.+?\});/s.exec(page)?.[1];
  if (!raw) {
    return null;
  }
  try {
    // The blob is a plain JS object literal; undefined values make it invalid JSON.
    return parseJsonObject<JsonObject>(
      raw.replace(/([:,[{]\s*)undefined(\s*[,}\]])/g, "$1null$2"),
      "bilibili",
    );
  } catch {
    return null;
  }
}

function partPages(data: JsonObject): Page[] {
  const pages = nested(data, "videoData", "pages");
  if (!Array.isArray(pages)) {
    return [];
  }
  const result: Page[] = [];
  for (const entry of pages) {
    const cid = str(isObject(entry) ? entry.cid : undefined);
    if (!cid) {
      continue;
    }
    result.push({
      cid,
      page: num(isObject(entry) ? entry.page : undefined),
      part: str(isObject(entry) ? entry.part : undefined),
    });
  }
  return result;
}

function extension(url: string): string {
  const path = splitOriginAndPath(url)?.path ?? "";
  const match = /\.([a-z0-9]{2,4})$/i.exec(path);
  // Progressive pieces are mostly mp4; the historical container was flv.
  return match ? `.${match[1].toLowerCase()}` : ".flv";
}

interface PlayInfo {
  readonly pieces: DownloadPiece[];
  readonly hasDash: boolean;
}

async function playInfo(ctx: HostContext, aid: string, cid: string): Promise<PlayInfo> {
  const query = `cid=${cid}&aid=${aid}&qn=120&fnval=1&fourk=0`;
  const resp = await ctx.http.fetch(`${PLAY_URL}?${query}`, {
    headers: { Referer: REFERER, Origin: "https://www.bilibili.com" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bilibili playurl returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<JsonObject>(resp.text, "bilibili playurl");
  const code = num(body.code);
  if (code !== 0) {
    throw new Error(
      `bilibili playurl error ${code ?? "unknown"}: ${str(body.message) ?? ""}`.trim(),
    );
  }
  const data = isObject(body.data) ? body.data : {};
  const pieces: DownloadPiece[] = [];
  for (const entry of Array.isArray(data.durl) ? data.durl : []) {
    const url = str(isObject(entry) ? entry.url : undefined);
    if (!url) {
      continue;
    }
    pieces.push({
      url,
      order: num(isObject(entry) ? entry.order : undefined),
      size: num(isObject(entry) ? entry.size : undefined),
    });
  }
  return { pieces, hasDash: isObject(data.dash) };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "bilibili-video",
    name: "Bilibili Video",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?bilibili\\.com/video/(?:av\\d+|BV[0-9A-Za-z]+)"],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = VIDEO_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid bilibili video url");
    }
    const wantedPage = Number.parseInt(/(?:^|&)p=(\d+)/.exec(match[3] ?? "")?.[1] ?? "", 10);

    const resp = await ctx.http.fetch(url, { headers: { Referer: REFERER } });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`bilibili returned HTTP ${resp.status}`);
    }
    const data = initialState(resp.text);
    const errorCode = num(nested(data, "error", "code"));
    if (!data || errorCode === 404) {
      throw new Error("video not found");
    }

    const aid = str(data.aid);
    const title = str(nested(data, "videoData", "title"));
    const pages = partPages(data);
    if (!aid || !title || pages.length === 0) {
      throw new Error("video not found");
    }

    const selected =
      Number.isFinite(wantedPage) && pages.length > 1 && pages[wantedPage - 1]
        ? [pages[wantedPage - 1]]
        : pages;

    const links: { url: string; filename: string; sizeBytes?: number }[] = [];
    for (const page of selected) {
      const info = await playInfo(ctx, aid, page.cid);
      if (info.pieces.length === 0) {
        throw new Error(info.hasDash ? "needs DASH" : "video not found");
      }
      for (const piece of info.pieces) {
        let name = title;
        if (page.part && pages.length > 1) {
          name += ` P${page.page ?? ""} ${page.part}`.replace(/\s+/g, " ");
        }
        if (info.pieces.length > 1) {
          name += `.part${piece.order ?? 0}`;
        }
        links.push({
          url: piece.url,
          filename: `${name}${extension(piece.url)}`,
          sizeBytes: piece.size,
        });
      }
    }

    // shortcut: bangumi (/bangumi/play, /bangumi/media) is not ported; it needs the paid-season API.
    return { packageName: title, links };
  },
});
