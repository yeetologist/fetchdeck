import { decodeHtmlEntities, utf8Bytes } from "../../lib/common.ts";
import { base64ToBytes, bytesToBase64, decodeUtf8 } from "../../lib/mega.ts";
import { sha256Hex } from "../../lib/sha256.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?desihoes\\.com/(?:video/\\d+/[a-z0-9\\-]+|embed/[a-f0-9]+)/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VIDEO_RE = /https?:\/\/(?:www\.)?desihoes\.com\/video\/\d+\/([a-z0-9-]+)/i;

type Media = { found: false } | { found: true; mediaUrl: string; filename: string };

async function getPage(
  ctx: HostContext,
  url: string,
): Promise<{ html: string; url: string } | undefined> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  // Missing videos answer 404/500 or redirect away from the video path.
  if (resp.status === 404 || resp.status === 500) {
    return undefined;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`desihoes returned HTTP ${resp.status}`);
  }
  return { html: resp.text, url: resp.finalUrl ?? url };
}

/** The page AES-256-CBC encrypts each source; key/iv are hex SHA-256 prefixes of the two "vitem" halves. */
function decryptSource(ctx: HostContext, src: string, vitem: string): string | undefined {
  const [keySeed, ivSeed] = vitem.split(".");
  if (!keySeed || !ivSeed) {
    return undefined;
  }
  const plain = base64ToBytes(
    ctx.crypto.aesDecrypt({
      mode: "cbc",
      key: bytesToBase64(utf8Bytes(sha256Hex(keySeed).slice(0, 32))),
      iv: bytesToBase64(utf8Bytes(sha256Hex(ivSeed).slice(0, 16))),
      // src is base64 of the base64 ciphertext
      data: decodeUtf8(base64ToBytes(src)),
    }),
  );
  const pad = plain.at(-1) ?? 0;
  const url = decodeUtf8(plain.subarray(0, plain.length - (pad <= 16 ? pad : 0)));
  return /^https?:\/\//.test(url) ? url : undefined;
}

function findMediaUrl(ctx: HostContext, html: string): string | undefined {
  const vitem = /var\s+vitem\s*=\s*"([^"]+)"/.exec(html)?.[1];
  let best: { res: number; src: string } | undefined;
  for (const m of html.matchAll(/"src":"([^"]+)"[^}]*?"res":"(\d+)"/g)) {
    const res = Number(m[2]);
    if (!best || res > best.res) {
      best = { res, src: m[1] };
    }
  }
  const decrypted = vitem && best ? decryptSource(ctx, best.src, vitem) : undefined;
  return (
    decrypted ??
    /<source src="(https?:\/\/[^"]+\.mp4)"/.exec(html)?.[1] ??
    /"(https?:\/\/[^"]+\.mp4)"/.exec(html)?.[1]
  );
}

async function fetchMedia(ctx: HostContext, url: string): Promise<Media> {
  let page = await getPage(ctx, url);
  if (page && !VIDEO_RE.test(page.url)) {
    // Embed pages link to the real video page.
    const real = /\/embed\//i.test(page.url) ? VIDEO_RE.exec(page.html)?.[0] : undefined;
    page = real ? await getPage(ctx, real) : undefined;
  }
  const slug = page ? VIDEO_RE.exec(page.url)?.[1] : undefined;
  if (!page || !slug) {
    return { found: false };
  }
  if (/>\s*This is a private video/.test(page.html)) {
    throw new Error("desihoes: private video");
  }
  const mediaUrl = findMediaUrl(ctx, page.html);
  if (!mediaUrl) {
    return { found: false };
  }
  const title = /<meta property="og:title" content="([^"]+)"/.exec(page.html)?.[1];
  const name = title ? decodeHtmlEntities(title).trim() : slug.replaceAll("-", " ");
  return {
    found: true,
    mediaUrl: decodeHtmlEntities(mediaUrl),
    filename: `${name}.mp4`,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "desihoes",
    name: "DesiHoes",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchMedia(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchMedia(ctx, url);
    if (!info.found) {
      throw new Error("media not found on desihoes");
    }
    return { url: info.mediaUrl, filename: info.filename };
  },
});
