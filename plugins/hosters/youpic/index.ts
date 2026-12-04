import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { base64ToBytes } from "../../lib/mega.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?youpic\\.com/(?:image/(\\d+)(?:/([\\w-]+))?|([\\w-]+)/([0-9]{15,})/([0-9]{15,}))(?:/?)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const NEW_PATH_RE = /\/[\w-]+\/[0-9]{15,}\/([0-9]{15,})/i;
const SIZE_SUFFIX_FULL = "001271";

function encodeLeb128(photoId: string): Uint8Array | null {
  if (!/^\d+$/.test(photoId)) {
    return null;
  }
  let value = BigInt(photoId);
  const bytes: number[] = [];
  while (value >= 0x80n) {
    bytes.push(Number((value & 0x7fn) | 0x80n));
    value >>= 7n;
  }
  bytes.push(Number(value));
  return new Uint8Array(bytes);
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array): number {
  if (needle.length === 0 || needle.length > haystack.length) {
    return -1;
  }
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        continue outer;
      }
    }
    return i;
  }
  return -1;
}

function isKeyRecord(blob: Uint8Array, offset: number): boolean {
  if (offset + 33 > blob.length || blob[offset] !== 0x20) {
    return false;
  }
  return (
    blob[offset + 25] === 0 &&
    blob[offset + 26] === 0 &&
    blob[offset + 27] === 0 &&
    blob[offset + 28] === 0 &&
    blob[offset + 32] === 0
  );
}

function findImageKey(appB64: string, photoId: string): string | null {
  const varint = encodeLeb128(photoId);
  if (!varint) {
    return null;
  }
  let blob: Uint8Array;
  try {
    blob = base64ToBytes(appB64);
  } catch {
    return null;
  }
  const start = indexOfBytes(blob, varint);
  if (start < 0) {
    return null;
  }
  for (let pos = start; pos + 66 <= blob.length; pos += 1) {
    if (isKeyRecord(blob, pos) && isKeyRecord(blob, pos + 33)) {
      let hex = "";
      for (let i = pos + 34; i < pos + 66; i += 1) {
        hex += blob[i].toString(16).padStart(2, "0");
      }
      return hex;
    }
  }
  return null;
}

function cleanTitle(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\s*on YouPic$/i, "")
    .replace(/\s*—\s*YouPic$/i, "")
    .replace(/\s+by\s+.+$/i, "")
    .trim();
}

async function fetchImage(
  ctx: HostContext,
  url: string,
): Promise<
  | { readonly found: false }
  | { readonly found: true; readonly filename: string; readonly downloadUrl: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const urlPhotoId = match[5] ?? match[1];
  const urlSlug = match[2];

  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`youpic returned HTTP ${resp.status}`);
  }

  const finalUrl = resp.finalUrl || url;
  const photoId = NEW_PATH_RE.exec(finalUrl)?.[1] ?? urlPhotoId;

  let downloadUrl: string | null = null;
  const appB64 = /"app"\)\s*,\s*"([^"]+)"/.exec(resp.text)?.[1];
  if (appB64 && photoId) {
    const key = findImageKey(appB64, photoId);
    if (key) {
      downloadUrl = `https://youpic.com/i/${key}${SIZE_SUFFIX_FULL}`;
    }
  }
  if (!downloadUrl) {
    const cdnLarge = /"(https?:\/\/cdn\.[^/]+\/large\/[^"]+)"/i.exec(resp.text)?.[1];
    if (cdnLarge) {
      downloadUrl = decodeHtmlEntities(cdnLarge).replace(/\/large\//i, "/huge/");
    }
  }
  if (!downloadUrl) {
    const cardPath = /(\/card\/message\/\d+\/\d+)/.exec(resp.text)?.[1];
    if (cardPath) {
      downloadUrl = resolveRelativeUrl(finalUrl, cardPath);
    }
  }
  if (!downloadUrl) {
    return { found: false };
  }

  const rawTitle =
    ctx.html.select(resp.text, 'meta[property="og:title"]')[0]?.attrs.content?.trim() ??
    ctx.html.select(resp.text, "title")[0]?.text.trim();
  const title =
    (rawTitle ? cleanTitle(rawTitle) : "") ||
    (urlSlug ? urlSlug.replace(/-/g, " ").trim() : "") ||
    photoId;
  const filename = /\.[a-z0-9]{2,5}$/i.test(title) ? title : `${title}.jpg`;

  return {
    found: true,
    filename,
    downloadUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "youpic",
    name: "YouPic",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const img = await fetchImage(ctx, url);
    if (!img.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: img.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const img = await fetchImage(ctx, url);
    if (!img.found) {
      throw new Error("image not found on youpic");
    }
    return {
      url: img.downloadUrl,
      filename: img.filename,
    };
  },
});
