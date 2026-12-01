import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://sketch\\.pixiv\\.net/(@[^/?#]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 50;
const PAGE_COUNT = 20;

interface SketchMedia {
  readonly id?: number;
  readonly type?: string;
  readonly photo?: {
    readonly original?: {
      readonly url?: string;
    };
  };
}

interface SketchItem {
  readonly id?: number;
  readonly created_at?: string;
  readonly media?: readonly SketchMedia[];
}

interface SketchWallResponse {
  readonly _links?: {
    readonly next?: {
      readonly href?: string;
    };
  };
  readonly data?: {
    readonly items?: readonly SketchItem[];
  };
}

function extractUsername(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function extensionFromUrl(url: string): string {
  const clean = url.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot > clean.lastIndexOf("/")) {
    return clean.slice(dot);
  }
  return ".png";
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pixiv-sketch",
    name: "pixiv Sketch",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const username = extractUsername(url);
    if (!username) {
      throw new Error("invalid pixiv sketch url");
    }

    const links: DecryptedLink[] = [];
    const seenIds = new Set<string>();
    let nextUrl: string | undefined =
      `https://sketch.pixiv.net/api/walls/${username}/posts/public.json?count=${PAGE_COUNT}`;

    for (let page = 0; page < MAX_PAGES && nextUrl; page += 1) {
      const resp = await ctx.http.fetch(nextUrl, {
        headers: {
          "x-requested-with": `https://sketch.pixiv.net/${username}`,
          accept: "application/vnd.sketch-v1+json",
        },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status === 404 || resp.status === 410) {
        if (links.length === 0) {
          throw new Error("pixiv sketch user not found");
        }
        break;
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`pixiv sketch returned HTTP ${resp.status}`);
      }

      const body = parseJsonObject<SketchWallResponse>(resp.text, "pixiv sketch api");
      const items = body.data?.items ?? [];
      let stoppedOnDupe = false;

      for (const item of items) {
        const sketchId = item.id ?? 0;
        const dateFormatted = item.created_at
          ? /(\d{4}-\d{2}-\d{2})/.exec(item.created_at)?.[1]
          : undefined;
        if (!sketchId || !dateFormatted) {
          continue;
        }
        for (const media of item.media ?? []) {
          const mediaId = media.id ?? 0;
          const origUrl = media.photo?.original?.url?.trim();
          if (!mediaId || !media.type || !origUrl) {
            continue;
          }
          const key = String(mediaId);
          if (seenIds.has(key)) {
            stoppedOnDupe = true;
            break;
          }
          seenIds.add(key);
          const ext = extensionFromUrl(origUrl);
          links.push({
            url: origUrl,
            filename: `${dateFormatted}_${username}_${sketchId}_${mediaId}${ext}`,
          });
        }
        if (stoppedOnDupe) {
          break;
        }
      }

      if (stoppedOnDupe) {
        break;
      }
      const rawNext = body._links?.next?.href?.trim();
      nextUrl =
        rawNext && /^https?:\/\//i.test(rawNext)
          ? rawNext
          : rawNext?.startsWith("/")
            ? `https://sketch.pixiv.net${rawNext}`
            : undefined;
    }

    if (links.length === 0) {
      throw new Error("pixiv sketch posts not found");
    }

    return {
      packageName: username,
      links,
    };
  },
});
