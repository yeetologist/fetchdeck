import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERNS = [
  "^https?://(?:www\\.)?(?:zdf|logo|zdfheute)\\.de/.+",
  "^https?://(?:www\\.)?3sat\\.de/.+",
  "^https?://(?:www\\.)?phoenix\\.de/.*?-\\d+\\.html",
];
const URL_RES = URL_PATTERNS.map((p) => new RegExp(p, "i"));
const API = "https://api.zdf.de";
// Public player tokens the sites embed for the ptmd and content APIs.
const PTMD_TOKEN = "ahBaeMeekaiy5ohsai4bee4ki6Oopoi5quailieb";
const QUALITY_RANK = ["low", "med", "medium", "high", "veryhigh", "hd", "fhd", "uhd"];

interface Track {
  readonly class?: string;
  readonly uri?: string;
}

interface Ptmd {
  readonly priorityList?: readonly {
    readonly formitaeten?: readonly {
      readonly isAdaptive?: boolean;
      readonly type?: string;
      readonly qualities?: readonly {
        readonly quality?: string;
        readonly audio?: { readonly tracks?: readonly Track[] };
      }[];
    }[];
  }[];
}

interface ContentDoc {
  readonly title?: string;
  readonly editorialDate?: string;
  readonly mainVideoContent?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

async function get(ctx: HostContext, url: string, token?: string) {
  const resp = await ctx.http.fetch(
    url,
    token ? { headers: { "Api-Auth": `Bearer ${token}` } } : undefined,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

/** Best non-adaptive MP4 of the main audio track, else the best HLS variant. */
async function pickStream(
  ctx: HostContext,
  ptmdUrl: string,
  token: string,
): Promise<{ url: string; ext: string }> {
  const resp = await get(ctx, ptmdUrl, token);
  if (resp.status === 403) {
    throw new Error("geo-blocked");
  }
  if (resp.status !== 200) {
    throw new Error(`zdf ptmd returned HTTP ${resp.status}`);
  }
  const ptmd = parseJsonObject<Ptmd>(resp.text, "zdf ptmd");
  let best: { uri: string; rank: number; ext: string } | undefined;
  let hls: string | undefined;
  for (const prio of ptmd.priorityList ?? []) {
    for (const f of prio.formitaeten ?? []) {
      for (const q of f.qualities ?? []) {
        const track = q.audio?.tracks?.find((t) => t.class === "main") ?? q.audio?.tracks?.[0];
        if (!track?.uri) {
          continue;
        }
        if (f.isAdaptive) {
          hls ??= /m3u8/.test(f.type ?? "") ? track.uri : undefined;
        } else {
          const ext = /webm|vorbis/.test(f.type ?? "") ? "webm" : "mp4";
          // Rank by quality; at equal quality prefer MP4 over WebM.
          const rank = QUALITY_RANK.indexOf(q.quality ?? "") * 2 + (ext === "mp4" ? 1 : 0);
          if (!best || rank > best.rank) {
            best = { uri: track.uri, rank, ext };
          }
        }
      }
    }
  }
  if (best) {
    return { url: best.uri, ext: best.ext };
  }
  if (!hls) {
    throw new Error("needs DASH");
  }
  const master = await get(ctx, hls);
  return { url: bestHlsUrl(hls, master.text), ext: "mp4" };
}

/** Old pages: an `apiToken` plus a content-document URL whose `mainVideoContent` names the ptmd template. */
async function viaContentDoc(
  ctx: HostContext,
  page: string,
): Promise<{ ptmd: string; title?: string; token: string }> {
  const token = /apiToken"?\s*:\s*["']([^"']+)/.exec(page)?.[1];
  const docUrl =
    /"content"\s*:\s*"(https?:\/\/[^/]+\/content\/documents\/[^"]+\.json\?profile=[^"]+)"/.exec(
      page,
    )?.[1];
  if (!token || !docUrl) {
    throw new Error("zdf: no video on this page");
  }
  return { ...(await contentDocPtmd(ctx, docUrl, token)), token };
}

async function contentDocPtmd(ctx: HostContext, docUrl: string, token?: string) {
  const resp = await get(ctx, docUrl, token);
  if (resp.status === 404) {
    throw new Error("video not found");
  }
  const doc = parseJsonObject<ContentDoc>(resp.text, "zdf content");
  const target = doc.mainVideoContent?.["http://zdf.de/rels/target"];
  const streams = (target?.streams as { default?: Record<string, string> } | undefined)?.default;
  const template = (streams ?? (target as Record<string, string> | undefined))?.[
    "http://zdf.de/rels/streams/ptmd-template"
  ];
  if (typeof template !== "string") {
    throw new Error("video not found");
  }
  const date = /^\d{4}-\d{2}-\d{2}/.exec(doc.editorialDate ?? "")?.[0];
  const abs = template.startsWith("/") ? `${API}${template}` : template;
  return {
    ptmd: abs.replace("{playerId}", "android_native_5"),
    title: doc.title ? `${date ? `${date}_` : ""}${doc.title}` : undefined,
  };
}

async function phoenix(ctx: HostContext, url: string): Promise<DecryptedLink[]> {
  const id = /-(\d+)\.html/.exec(url)?.[1];
  const resp = await get(ctx, `https://www.phoenix.de/response/id/${id}`);
  if (resp.status === 404) {
    throw new Error("video not found");
  }
  const parts =
    parseJsonObject<{ absaetze?: readonly { typ?: string; id?: string; content?: unknown }[] }>(
      resp.text,
      "phoenix",
    ).absaetze ?? [];
  const out: DecryptedLink[] = [];
  for (const p of parts) {
    if (p.typ === "video-youtube" && p.id) {
      out.push(`https://www.youtube.com/watch?v=${p.id}`);
    } else if (p.typ === "video-smubl") {
      const doc = await contentDocPtmd(
        ctx,
        `https://www.phoenix.de/php/mediaplayer/data/beitrags_details.php?id=${String(p.content)}&profile=player2`,
      );
      const s = await pickStream(ctx, doc.ptmd, PTMD_TOKEN);
      out.push({ url: s.url, filename: `${doc.title ?? id}.${s.ext}` });
    }
  }
  return out;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "zdf",
    name: "ZDF, 3sat, phoenix, logo!, ZDFheute",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: URL_PATTERNS,
  },

  canHandle(url: string): boolean {
    return URL_RES.some((re) => re.test(url));
  },

  async decryptLinks(ctx, url) {
    if (/phoenix\.de/i.test(url)) {
      const links = await phoenix(ctx, url);
      if (links.length === 0) {
        throw new Error("video not found");
      }
      return links;
    }
    const resp = await get(ctx, url);
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("video not found");
    }
    const page = resp.text
      .replace(/\\"/g, '"')
      .replace(/\\\//g, "/")
      .replace(/\\u002F/gi, "/");
    const ogTitle = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(page)?.[1];
    const template = /"ptmdTemplate"\s*:\s*"(\/tmd\/[^"]+)"/.exec(page)?.[1];
    let ptmd: string;
    let title = ogTitle ? decodeHtmlEntities(ogTitle) : undefined;
    let token = PTMD_TOKEN;
    if (template) {
      ptmd = `${API}${template.replace("{playerId}", "android_native_5")}`;
    } else {
      const doc = await viaContentDoc(ctx, page);
      ptmd = doc.ptmd;
      title = doc.title ?? title;
      token = doc.token;
    }
    const s = await pickStream(ctx, ptmd, token);
    return { packageName: title, links: [{ url: s.url, filename: `${title ?? "zdf"}.${s.ext}` }] };
  },
});
