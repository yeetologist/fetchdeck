import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const FILM_URL_RE = /^https?:\/\/(?:www\.)?dctp\.tv\/filme\/([a-z0-9_-]+)/i;
const STATE_RE = /window\.__PRELOADED_STATE__\s*=\s*(\{[\s\S]*?\});/;
const JSON_SCRIPT_RE = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/i;

interface MediaItem {
  readonly title?: string;
  readonly airdate?: string;
  readonly web_airdate?: string;
  readonly uuid?: string;
  readonly is_wide?: boolean;
}

interface State {
  readonly ivms?: { readonly media_items?: readonly MediaItem[] };
  readonly props?: { readonly pageProps?: { readonly media?: MediaItem } };
}

interface Film {
  readonly url: string;
  readonly filename: string;
}

function readMedia(html: string): MediaItem | null {
  const raw = STATE_RE.exec(html)?.[1] ?? JSON_SCRIPT_RE.exec(html)?.[1];
  if (!raw) {
    return null;
  }
  const state = parseJsonObject<State>(raw, "dctp.tv");
  return state.ivms?.media_items?.[0] ?? state.props?.pageProps?.media ?? null;
}

async function readFilm(ctx: HostContext, url: string): Promise<Film | null> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`dctp.tv page returned HTTP ${resp.status}`);
  }
  const media = readMedia(resp.text);
  if (!media) {
    return null;
  }
  const title = decodeHtmlEntities(media.title ?? "").trim();
  const uuid = media.uuid?.trim();
  if (!title || !uuid) {
    throw new Error("dctp.tv item has no media");
  }
  const date = (media.airdate ?? media.web_airdate ?? "").trim();
  const scalefactor = media.is_wide === true ? "720p" : "0500_4x3";
  return {
    url: `https://cdn-segments.dctp.tv/${uuid}_dctp_${scalefactor}.m4v/playlist.m3u8`,
    filename: safeName(
      date.length > 0 ? `${date}_dctpTV_${title}` : `dctpTV_${title}`,
      uuid,
      ".mp4",
    ),
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "dctp",
    name: "dctp.tv",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?dctp\\.tv/filme/[a-z0-9_-]+/?"],
  },

  canHandle(url: string): boolean {
    return FILM_URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const film = await readFilm(ctx, url);
    if (!film) {
      return { state: "offline" };
    }
    return { state: "online", filename: film.filename };
  },

  async resolveDownload(ctx, url) {
    const film = await readFilm(ctx, url);
    if (!film) {
      throw new Error("dctp.tv film not found");
    }
    return { url: film.url, filename: film.filename };
  },
});
