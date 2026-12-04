import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?gamebanana\\.com/(?:mods/(?:download/)?(\\d+)(?:#.*)?|linkfilter\\?url=(https?%3A%2F%2F[^&#\\s]+).*)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://gamebanana.com/apiv12";

interface GameBananaFile {
  readonly _sDownloadUrl?: string;
  readonly _sFile?: string;
  readonly _nFilesize?: number;
}

interface GameBananaAltSource {
  readonly url?: string;
}

interface GameBananaProfile {
  readonly _sName?: string;
  readonly _sErrorCode?: string;
  readonly _aFiles?: readonly GameBananaFile[];
  readonly _aAlternateFileSources?: readonly GameBananaAltSource[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gamebanana",
    name: "GameBanana",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid gamebanana url");
    }
    if (match[2]) {
      const target = decodeURIComponent(match[2]).trim();
      if (!/^https?:\/\//i.test(target)) {
        throw new Error("invalid gamebanana linkfilter target");
      }
      return [target];
    }

    const modId = match[1];
    const resp = await ctx.http.fetch(`${API_BASE}/Mod/${modId}/ProfilePage`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("gamebanana mod not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gamebanana API returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<GameBananaProfile>(resp.text, "gamebanana profile");
    if (data._sErrorCode === "NO_SUCH_RECORD") {
      throw new Error("gamebanana mod not found");
    }

    const links: DecryptedLink[] = [];
    for (const file of data._aFiles ?? []) {
      if (!file._sDownloadUrl) {
        continue;
      }
      links.push({
        url: file._sDownloadUrl,
        filename: file._sFile ? decodeHtmlEntities(file._sFile).trim() : undefined,
        sizeBytes:
          typeof file._nFilesize === "number" && file._nFilesize >= 0 ? file._nFilesize : undefined,
      });
    }
    for (const alt of data._aAlternateFileSources ?? []) {
      if (alt.url) {
        links.push({ url: alt.url });
      }
    }
    if (links.length === 0) {
      throw new Error("gamebanana mod has no downloadable files");
    }

    return {
      packageName: data._sName ? decodeHtmlEntities(data._sName).trim() : undefined,
      links,
    };
  },
});
