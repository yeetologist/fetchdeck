import { parseJsonObject } from "../../lib/common.ts";
import { bestHlsUrl } from "../../lib/hls.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?(?:srf|rts|rsi|rtr|swissinfo)\\.ch/.+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const URN_RE = /urn:(?:srf|rts|rsi|rtr|swi):(?:audio|video):[a-f0-9-]+/gi;

interface Resource {
  readonly quality?: string;
  readonly protocol?: string;
  readonly url?: string;
}

interface Chapter {
  readonly urn?: string;
  readonly title?: string;
  readonly date?: string;
  readonly vendor?: string;
  readonly mediaType?: string;
  readonly blockReason?: string | null;
  readonly podcastHdUrl?: string | null;
  readonly podcastSdUrl?: string | null;
  readonly resourceList?: readonly Resource[];
}

interface Composition {
  readonly chapterList?: readonly Chapter[];
}

async function getText(ctx: HostContext, url: string): Promise<{ status: number; text: string }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  return resp;
}

/** Akamai `.csmil` masters need an `hdnts` token from the player's token service. */
async function signedHls(ctx: HostContext, master: string): Promise<string> {
  const acl = /^https?:\/\/[^/]+(\/.+\.csmil)/.exec(master)?.[1];
  let url = master;
  let signedQuery = "";
  if (acl) {
    const tok = await getText(ctx, `https://player.rts.ch/akahd/token?acl=${acl}/*`);
    const auth = parseJsonObject<{ token?: { authparams?: string } }>(tok.text, "srgssr token")
      .token?.authparams;
    const hdnts = auth ? /hdnts=(.+)/.exec(auth)?.[1] : undefined;
    if (!hdnts) {
      throw new Error("srgssr token service returned no authparams");
    }
    signedQuery = `hdnts=${encodeURIComponent(hdnts).replace(/\*/g, "%2A")}`;
    const sep = url.includes("?") ? "&" : "?";
    url = `${url}${sep}${signedQuery}`;
  }
  const resp = await getText(ctx, url);
  if (resp.status !== 200) {
    throw new Error(`srgssr HLS master returned HTTP ${resp.status}`);
  }
  const best = bestHlsUrl(url, resp.text);
  // Akamai checks the token per path segment, so the variant needs it too.
  if (signedQuery && !best.includes("hdnts=")) {
    return `${best}${best.includes("?") ? "&" : "?"}${signedQuery}`;
  }
  return best;
}

function progressiveUrl(ch: Chapter): string | undefined {
  const http = (ch.resourceList ?? []).filter((r) => /^https?$/i.test(r.protocol ?? "") && r.url);
  return (
    ch.podcastHdUrl ||
    http.find((r) => r.quality === "HD")?.url ||
    ch.podcastSdUrl ||
    http[0]?.url ||
    undefined
  );
}

async function crawlUrn(ctx: HostContext, urn: string): Promise<DecryptedLink[]> {
  const resp = await getText(
    ctx,
    `https://il.srgssr.ch/integrationlayer/2.0/mediaComposition/byUrn/${urn}.json?onlyChapters=false&vector=portalplay`,
  );
  if (resp.status === 404) {
    return [];
  }
  const root = parseJsonObject<Composition>(resp.text, "srgssr integration layer");
  const out: DecryptedLink[] = [];
  let blockReason: string | undefined;
  for (const ch of root.chapterList ?? []) {
    const ext = /audio/i.test(ch.mediaType ?? "") ? ".mp3" : ".mp4";
    const name = `${(ch.date ?? "").slice(0, 10)}_${ch.vendor ?? ""}_${ch.title ?? urn}${ext}`;
    let url = progressiveUrl(ch);
    const hls = ch.resourceList?.find((r) => /^hls$/i.test(r.protocol ?? ""))?.url;
    if (!url && hls) {
      url = await signedHls(ctx, hls);
    }
    if (url) {
      out.push({ url, filename: name });
    } else if (ch.blockReason) {
      blockReason = ch.blockReason;
    }
  }
  if (out.length === 0 && blockReason) {
    throw new Error(`geo-blocked: ${blockReason}`);
  }
  return out;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "srgssr",
    name: "SRG SSR (SRF, RTS, RSI, RTR, swissinfo)",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    // An urn in the URL itself (Play links) skips the page fetch.
    let urns = [...new Set(url.match(URN_RE) ?? [])];
    let packageName: string | undefined;
    if (urns.length === 0) {
      const page = await getText(ctx, url);
      if (page.status === 404 || page.status === 410) {
        throw new Error("srgssr page not found");
      }
      const assetIds = [...page.text.matchAll(/data-assetid="(urn:[^"]+)"/gi)].map((m) => m[1]);
      const detail = /"videoDetail"\s*:\s*\{[\s\S]*?"urn"\s*:\s*"(urn:[^"]+)"/.exec(page.text)?.[1];
      urns = [...new Set((detail ? [detail] : assetIds).join(" ").match(URN_RE) ?? [])];
      packageName = /<title>([^<]+)<\/title>/i.exec(page.text)?.[1]?.trim();
    }
    const links: DecryptedLink[] = [];
    for (const urn of urns) {
      links.push(...(await crawlUrn(ctx, urn)));
    }
    if (links.length === 0) {
      throw new Error("srgssr: no downloadable media found");
    }
    return { packageName, links };
  },
});
