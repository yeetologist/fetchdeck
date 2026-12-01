import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?aparat\\.com/v/([A-Za-z0-9]+)";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface Quality {
  readonly profile?: string;
  readonly urls?: readonly string[];
}
interface ShowResponse {
  readonly data?: {
    readonly status?: number;
    readonly attributes?: {
      readonly title?: string;
      readonly file_link_all?: readonly Quality[];
    };
  };
}

// shortcut: single videos only, best quality only; playlists (/playlist/<id>) are not crawled.
export default defineDecrypterPlugin({
  manifest: {
    id: "aparat",
    name: "Aparat",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const id = URL_RE.exec(url)?.[1];
    if (!id) {
      throw new Error("unsupported aparat URL");
    }
    const resp = await ctx.http.fetch(
      `https://www.aparat.com/api/fa/v1/video/video/show/videohash/${id}?pr=1&mf=1`,
    );
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 400 || resp.status === 404) {
      throw new Error("aparat video not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`aparat returned HTTP ${resp.status}`);
    }
    const data = parseJsonObject<ShowResponse>(resp.text, "aparat").data;
    if (data?.status === 404 || data?.status === 410) {
      throw new Error("aparat video not found");
    }
    let best: { height: number; url: string } | undefined;
    for (const q of data?.attributes?.file_link_all ?? []) {
      const height = Number.parseInt(/^(\d+)p$/i.exec(q.profile ?? "")?.[1] ?? "", 10);
      const direct = q.urls?.[0];
      if (direct && height > (best?.height ?? 0)) {
        best = { height, url: direct };
      }
    }
    if (!best) {
      throw new Error("aparat video has no downloadable quality");
    }
    const title = decodeHtmlEntities(data?.attributes?.title ?? "").trim() || id;
    return {
      packageName: title,
      links: [{ url: best.url, filename: `${title}_${best.height}p.mp4` }],
    };
  },
});
