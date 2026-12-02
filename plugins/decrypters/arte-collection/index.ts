import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?arte\\.tv/([a-z]{2})/videos/(RC-\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const EMAC_BASE = "https://api.arte.tv/api/emac/v3";
const PLAYER_BASE = "https://api.arte.tv/api/player/v2/playlist";

interface Collection {
  readonly title?: string;
  readonly zones?: readonly { readonly name?: string; readonly id?: string }[];
}

interface Playlist {
  readonly data?: {
    readonly attributes?: {
      readonly metadata?: { readonly title?: string };
      readonly items?: readonly {
        readonly providerId?: string;
        readonly link?: { readonly url?: string };
      }[];
    };
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "arte-collection",
    name: "ARTE Collections",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const m = URL_RE.exec(url);
    if (!m) {
      throw new Error("invalid arte collection url");
    }
    const lang = m[1];
    const collectionId = m[2];
    const collectionResp = await ctx.http.fetch(
      `${EMAC_BASE}/${lang}/web/collections/${collectionId}/`,
    );
    if (isChallenge(collectionResp)) {
      throw blockedError();
    }
    if (collectionResp.status === 404) {
      throw new Error("arte collection not found");
    }
    if (collectionResp.status < 200 || collectionResp.status >= 300) {
      throw new Error(`arte collection returned HTTP ${collectionResp.status}`);
    }
    const collection = parseJsonObject<Collection>(collectionResp.text, "arte collection");
    // Every season is a sub-collection ("<collection>_<season>") with its own playlist.
    const playlistIds: string[] = [];
    for (const zone of collection.zones ?? []) {
      if (zone.name !== "collection_subcollection" || !zone.id) {
        continue;
      }
      const season = /_(RC-\d+)$/.exec(zone.id)?.[1];
      if (season && !playlistIds.includes(season)) {
        playlistIds.push(season);
      }
    }
    if (playlistIds.length === 0) {
      playlistIds.push(collectionId);
    }
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    for (const playlistId of playlistIds) {
      const resp = await ctx.http.fetch(`${PLAYER_BASE}/${lang}/${playlistId}`);
      if (resp.status === 404) {
        continue;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`arte playlist returned HTTP ${resp.status}`);
      }
      // Playlists repeat items across seasons, so dedupe by provider id.
      for (const item of parseJsonObject<Playlist>(resp.text, "arte playlist").data?.attributes
        ?.items ?? []) {
        const target = item.link?.url;
        const key = item.providerId ?? target;
        if (!target || !key || seen.has(key)) {
          continue;
        }
        seen.add(key);
        links.push(target);
      }
    }
    if (links.length === 0) {
      throw new Error("arte collection has no videos");
    }
    return { packageName: collection.title ?? collectionId, links };
  },
});
