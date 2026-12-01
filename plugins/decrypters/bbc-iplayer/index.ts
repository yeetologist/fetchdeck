import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const VIDEO_URL_RE = /^https?:\/\/(?:www\.)?bbc\.(?:co\.uk|com)\/video\/([a-z][a-z0-9]{7})/i;
const MEDIA_BASE = "https://open.live.bbc.co.uk/mediaselector/6/select/version/2.0/mediaset";
const GEO_RESULTS = new Set(["geolocation", "notukerror"]);

interface MediaConnection {
  readonly href?: string;
  readonly protocol?: string;
  readonly transferFormat?: string;
  readonly priority?: number;
}

interface Media {
  readonly kind?: string;
  readonly connection?: readonly MediaConnection[];
}

interface MediaSelection {
  readonly result?: string;
  readonly media?: readonly Media[];
}

async function select(ctx: HostContext, mediaset: string, vpid: string): Promise<MediaSelection> {
  const resp = await ctx.http.fetch(`${MEDIA_BASE}/${mediaset}/vpid/${vpid}/format/json`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    let selection: MediaSelection | null = null;
    try {
      selection = JSON.parse(resp.text) as MediaSelection;
    } catch {
      return { result: "notfound" };
    }
    return selection;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`bbc mediaselector returned HTTP ${resp.status}`);
  }
  return parseJsonObject<MediaSelection>(resp.text, "bbc mediaselector");
}

function httpsConnections(selection: MediaSelection, kind: string): MediaConnection[] {
  return (selection.media ?? [])
    .filter((media) => (media.kind ?? "").toLowerCase() === kind)
    .flatMap((media) => media.connection ?? [])
    .filter((connection) => connection.protocol === "https" && connection.href);
}

function captionConnections(selection: MediaSelection): MediaConnection[] {
  return httpsConnections(selection, "captions").sort(
    (left, right) => (right.priority ?? 0) - (left.priority ?? 0),
  );
}

export default defineDecrypterPlugin({
  manifest: {
    id: "bbc-iplayer",
    name: "BBC iPlayer",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?bbc\\.(?:co\\.uk|com)/video/[a-z][a-z0-9]{7}.*$"],
  },

  canHandle(url: string): boolean {
    return VIDEO_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const vpid = VIDEO_URL_RE.exec(url)?.[1];
    if (!vpid) {
      throw new Error("invalid bbc video url");
    }
    // `iptv-all` carries the best streams; `pc` is the fallback for items without an iPlayer set.
    let selection = await select(ctx, "iptv-all", vpid);
    if (!selection.media || selection.media.length === 0) {
      selection = await select(ctx, "pc", vpid);
    }
    const result = (selection.result ?? "").toLowerCase();
    if (GEO_RESULTS.has(result)) {
      throw new Error("this content is not available in your country (geo-blocked)");
    }
    if (!selection.media || selection.media.length === 0) {
      throw new Error("bbc video not found");
    }

    const links: DecryptedLink[] = [];
    const hls = httpsConnections(selection, "video");
    const stream = hls.find((connection) => connection.transferFormat === "hls") ?? hls[0];
    if (!stream?.href) {
      throw new Error("bbc video has no HLS stream");
    }
    // shortcut: the HLS *master* playlist is returned; the core picks the variant it wants.
    links.push({ url: stream.href, filename: `${vpid}.mp4` });
    const caption = captionConnections(selection)[0];
    if (caption?.href) {
      links.push({ url: caption.href, filename: `${vpid}.ttml` });
    }
    return { packageName: vpid, links };
  },
});
