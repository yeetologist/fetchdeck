import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?subsource\\.net/subtitles/([\\w-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.subsource.net";

interface SubEntry {
  readonly id?: string | number;
  readonly language?: string;
  readonly link?: string;
}

interface SubtitlesListResponse {
  readonly movie?: {
    readonly title?: string;
  };
  readonly subtitles?: readonly SubEntry[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "subsource-crawler",
    name: "SubSource Movie Subtitles",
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
      throw new Error("invalid subsource.net subtitles url");
    }
    const titleSlug = match[1];
    const resp = await ctx.http.fetch(`${API_BASE}/v1/subtitles/${titleSlug}`, {
      headers: {
        Origin: "https://subsource.net",
        Referer: "https://subsource.net/",
      },
    });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("subsource.net title not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`subsource.net API returned HTTP ${resp.status}`);
    }

    const parsed = parseJsonObject<SubtitlesListResponse>(resp.text, "subsource subtitles list");
    const links: DecryptedLink[] = [];
    const seen = new Set<string>();

    for (const sub of parsed.subtitles ?? []) {
      if (sub.id === undefined || !sub.link) {
        continue;
      }
      const subId = String(sub.id);
      if (seen.has(subId)) {
        continue;
      }
      seen.add(subId);
      const itemUrl = /^https?:\/\//i.test(sub.link)
        ? sub.link
        : `https://subsource.net/subtitle/${sub.link.replace(/^\//, "")}`;
      const lang = sub.language ?? "unknown";
      links.push({
        url: itemUrl,
        filename: `${titleSlug}_${lang}_${subId}.zip`,
      });
    }

    if (links.length === 0) {
      throw new Error("subsource.net returned no subtitles");
    }

    const packageName = parsed.movie?.title
      ? decodeHtmlEntities(parsed.movie.title).trim()
      : undefined;

    return {
      packageName: packageName && packageName.length > 0 ? packageName : undefined,
      links,
    };
  },
});
