import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS = [
  "^https?://(?:\\w+\\.)?ardmediathek\\.de/.+",
  "^https?://(?:\\w+\\.)?(?:daserste|sportschau|wdr)\\.de/.*?\\.html",
  "^https?://(?:\\w+\\.)?(?:wdrmaus|sandmann|tagesschau|ndr|mdr|sputnik|eurovision)\\.de/.+",
];
const URL_RES = URL_PATTERNS.map((p) => new RegExp(p, "i"));
const API = "https://api.ardmediathek.de";

interface Candidate {
  readonly url: string;
  readonly height: number;
}

interface Found {
  title?: string;
  readonly mp4: Candidate[];
  readonly hls: string[];
}

async function get(ctx: HostContext, url: string) {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 400 || resp.status === 410) {
    throw new Error("video not found");
  }
  if (resp.status === 403) {
    throw new Error("geo-blocked");
  }
  return resp;
}

function addUrl(found: Found, raw: unknown, height: number) {
  if (typeof raw !== "string") {
    return;
  }
  const url = raw.startsWith("//") ? `https:${raw}` : raw;
  if (/\.m3u8(?:$|\?)/i.test(url)) {
    found.hls.push(url);
  } else if (/\.mp4(?:$|\?)/i.test(url)) {
    found.mp4.push({ url, height });
  }
}

/** Walks every media-collection shape the ARD players use (2024 `streams/media`, `_mediaArray`, WDR `mediaResource`). */
function walk(node: unknown, found: Found) {
  if (Array.isArray(node)) {
    for (const v of node) {
      walk(v, found);
    }
    return;
  }
  if (node === null || typeof node !== "object") {
    return;
  }
  const o = node as Record<string, unknown>;
  // Sign-language (DGS) and audio-description streams are alternates of the main one.
  if (
    o.kindName === "DGS" ||
    (Array.isArray(o.audios) && /audio-desc/i.test(JSON.stringify(o.audios)))
  ) {
    return;
  }
  const height = Number(o.maxVResolutionPx ?? o._height ?? o.height ?? 0) || 0;
  if (typeof o.mimeType === "string") {
    addUrl(found, o.url, height);
  }
  if (o._stream !== undefined) {
    const q = Number(o._quality);
    for (const s of Array.isArray(o._stream) ? o._stream : [o._stream]) {
      addUrl(found, s, Number.isFinite(q) ? q * 1000 + height : 0);
    }
  }
  if (typeof o.videoURL === "string") {
    addUrl(found, o.videoURL, 0);
  }
  found.title ??=
    (typeof o.clipTitle === "string" && o.clipTitle) ||
    (typeof o.trackerClipTitle === "string" && o.trackerClipTitle) ||
    undefined;
  for (const v of Object.values(o)) {
    walk(v, found);
  }
}

/** `-avCustom.xml` / `~playerXml.xml` assets of MDR and Das Erste. */
function parseAssetXml(xml: string, found: Found) {
  const normal = /<assets>([\s\S]*?)<\/assets>/.exec(xml)?.[1] ?? xml;
  for (const asset of normal.match(/<asset[\s\S]*?<\/asset>/g) ?? []) {
    const tag = (name: string) =>
      new RegExp(`<${name}>(?:<!\\[CDATA\\[)?([^<\\]]+)`).exec(asset)?.[1]?.trim();
    const url =
      tag("progressiveDownloadUrl") ?? tag("fileName") ?? tag("adaptiveHttpStreamingRedirectorUrl");
    addUrl(found, url, Number(tag("frameHeight") ?? 0) || 0);
  }
  found.title ??= /<(?:shareTitle|broadcastName|headline)>(?:<!\[CDATA\[)?([^<\]]+)/.exec(xml)?.[1];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function ardmediathek(ctx: HostContext, url: string, found: Found) {
  const path = /^https?:\/\/[^/]+(\/[^?#]*)/.exec(url)?.[1] ?? "";
  const id = /\/player\/([^/]+)/.exec(path)?.[1] ?? /\/([^/]+)\/?$/.exec(path)?.[1];
  if (!id) {
    throw new Error("video not found");
  }
  const resp = await get(ctx, `${API}/page-gateway/pages/ard/item/${id}?embedded=false&mcV6=true`);
  const root = parseJson(resp.text) as { widgets?: Record<string, unknown>[] } | undefined;
  const video = root?.widgets?.[0];
  if (!video) {
    throw new Error("video not found");
  }
  if (video.type === "player_live") {
    throw new Error("livestreams are not supported");
  }
  if (video.blockedByFsk === true) {
    throw new Error("age-restricted (FSK): only available at night");
  }
  const date = /^\d{4}-\d{2}-\d{2}/.exec(String(video.broadcastedOn ?? ""))?.[0];
  found.title = `${date ? `${date}_` : ""}${String(video.title ?? id)}`;
  walk(video.mediaCollection, found);
}

async function sitePage(ctx: HostContext, url: string, found: Found) {
  const mdr = /mdr\.de\/.+\/((?:video|audio)-\d+)\.html/i.exec(url);
  if (mdr) {
    const xml = await get(ctx, `https://www.mdr.de/mediathek/mdr-videos/d/${mdr[1]}-avCustom.xml`);
    parseAssetXml(xml.text, found);
    return;
  }
  const page = (await get(ctx, url)).text;
  const og = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(page)?.[1];
  // Players embed their media collection as (HTML-escaped) JSON in a data attribute.
  for (const m of page.matchAll(/data-(?:config|v|ctrl-player)\s*=\s*(["'])(\{[\s\S]*?\})\1/g)) {
    walk(parseJson(decodeHtmlEntities(m[2])), found);
  }
  for (const m of page.matchAll(/gseaInlineMediaData\["[^"]+"\]\s*=\s*(\{.*?\});\s*<\/script>/g)) {
    walk(parseJson(m[1]), found);
  }
  const wdrJsonp = /.mediaObj.\s*:\s*\{\s*.url.\s*:\s*.(https?:\/\/[^<>"']+)/.exec(page)?.[1];
  if (wdrJsonp && found.mp4.length + found.hls.length === 0) {
    const js = (await get(ctx, wdrJsonp)).text;
    walk(parseJson(/storeAndPlay\((\{.*\})\);/s.exec(js)?.[1] ?? ""), found);
  }
  const ndrId = /([A-Za-z0-9]+\d+)-(?:ard)?player_[^"]+"/.exec(page)?.[1];
  if (ndrId && /ndr\.de/i.test(url) && found.mp4.length + found.hls.length === 0) {
    walk(parseJson((await get(ctx, `https://www.ndr.de/${ndrId}-ardjson.json`)).text), found);
  }
  const xmlUrl =
    /'((?:https?:\/\/|\\?\/)[^<>"']+-avCustom\.xml)'/.exec(page)?.[1]?.replace(/\\/g, "") ??
    (/daserste\.de/i.test(url) && /data-ctrl-player=/.test(page)
      ? url.replace(".html", "~playerXml.xml")
      : undefined);
  if (xmlUrl && found.mp4.length + found.hls.length === 0) {
    const abs = resolveRelativeUrl(url, xmlUrl);
    if (abs) {
      parseAssetXml((await get(ctx, abs)).text, found);
    }
  }
  found.title ??= og ? decodeHtmlEntities(og) : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ard",
    name: "ARD Mediathek & ARD broadcasters",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return URL_RES.some((re) => re.test(url));
  },

  async decryptLinks(ctx, url) {
    const found: Found = { mp4: [], hls: [] };
    if (/ardmediathek\.de/i.test(url)) {
      await ardmediathek(ctx, url, found);
    } else {
      await sitePage(ctx, url, found);
    }
    const name = `${found.title ?? "ard"}.mp4`;
    const best = found.mp4.sort((a, b) => b.height - a.height)[0];
    let link: DecryptedLink;
    if (best) {
      link = { url: best.url, filename: name };
    } else if (found.hls[0]) {
      const master = (await get(ctx, found.hls[0])).text;
      link = { url: bestHlsUrl(found.hls[0], master), filename: name };
    } else {
      throw new Error("ard: no downloadable video on this page");
    }
    return { packageName: found.title, links: [link] };
  },
});
