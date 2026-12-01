import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_RE =
  /^https?:\/\/[\w.]*apple\.com\/(?:trailers\/[\w-]+\/[\w-]+\/|[a-z0-9-]+\/movie\/[a-z0-9-]+\/id\d+)/i;

interface SizeEntry {
  readonly src?: string;
  readonly srcAlt?: string;
  readonly width?: number;
  readonly height?: number;
}

interface Clip {
  readonly title?: string;
  readonly versions?: { readonly enus?: { readonly sizes?: Record<string, SizeEntry> } };
}

interface Feed {
  readonly page?: { readonly movie_title?: string };
  readonly clips?: readonly Clip[];
}

interface DataOnly {
  readonly storePlatformData?: {
    readonly "product-dv"?: {
      readonly results?: Record<
        string,
        {
          readonly nameSortValue?: string;
          readonly movieClips?: readonly {
            readonly clipAssets?: readonly { readonly url?: string }[];
          }[];
        }
      >;
    };
  };
}

function extensionOf(url: string): string {
  return /\.([A-Za-z0-9]{2,4})$/.exec(url.split(/[?#]/)[0])?.[1]?.toLowerCase() ?? "mov";
}

function basename(url: string): string {
  const path = url.split(/[?#]/)[0];
  return path.slice(path.lastIndexOf("/") + 1) || "trailer";
}

function safeName(raw: string): string {
  return raw.replace(/[\\/:*?"<>|]+/g, "-").trim();
}

interface Quality {
  readonly url: string;
  readonly height: number;
}

function collectFeedQualities(feed: Feed): Quality[] {
  const out: Quality[] = [];
  for (const clip of feed.clips ?? []) {
    const sizes = clip.versions?.enus?.sizes;
    if (!sizes) {
      continue;
    }
    for (const entry of Object.values(sizes)) {
      const src = typeof entry?.src === "string" ? entry.src : "";
      if (src) {
        out.push({ url: src, height: typeof entry.height === "number" ? entry.height : 0 });
      }
      // The fallback source is only an alternative encoding for non-.mov files.
      if (src && !src.split(/[?#]/)[0].toLowerCase().endsWith(".mov") && entry.srcAlt) {
        out.push({
          url: entry.srcAlt,
          height: typeof entry.height === "number" ? entry.height : 0,
        });
      }
    }
  }
  return out;
}

function collectDataOnlyQualities(page: string): { title?: string; qualities: Quality[] } {
  const root = parseJsonObject<DataOnly>(page, "apple trailers");
  const results = root.storePlatformData?.["product-dv"]?.results;
  const first = results ? Object.values(results)[0] : undefined;
  const qualities: Quality[] = [];
  for (const clip of first?.movieClips ?? []) {
    for (const asset of clip.clipAssets ?? []) {
      if (typeof asset?.url === "string" && asset.url.length > 0) {
        qualities.push({
          url: asset.url,
          height: Number(/(\d{3,})x(\d{3,})/.exec(asset.url)?.[2] ?? 0),
        });
      }
    }
  }
  return { title: first?.nameSortValue, qualities };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "trailers-apple",
    name: "Apple Trailers",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://[\\w.]*apple\\.com/(?:trailers/[\\w-]+/[\\w-]+/|[a-z0-9-]+/movie/[a-z0-9-]+/id\\d+)",
    ],
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    let pageUrl = url;
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("trailer page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`apple trailers returned HTTP ${resp.status}`);
    }
    const html = resp.text;
    // Some pages ask to be loaded through a second URL first.
    const manual =
      /Click\s*<a href="(https:\/\/[^"]+)">\s*here\s*<\/a>\s*to load the page manually/i.exec(
        html,
      )?.[1];
    if (manual) {
      pageUrl = manual;
    }

    let title: string | undefined;
    let qualities: Quality[] = [];
    const filmId = /var FilmId\s*=\s*'?(\d+)'?;/.exec(html)?.[1];
    if (filmId) {
      const feedResp = await ctx.http.fetch(
        `https://trailers.apple.com/trailers/feeds/data/${filmId}.json`,
      );
      if (feedResp.status >= 200 && feedResp.status < 300) {
        const feed = parseJsonObject<Feed>(feedResp.text, "apple trailers feed");
        title = feed.page?.movie_title;
        qualities = collectFeedQualities(feed);
      }
    }
    if (qualities.length === 0) {
      const dataOnlyUrl = `${pageUrl}${pageUrl.includes("?") ? "&" : "?"}isWebExpV2=true&dataOnly=true`;
      const dataResp = await ctx.http.fetch(dataOnlyUrl);
      if (dataResp.status >= 200 && dataResp.status < 300) {
        const parsed = collectDataOnlyQualities(dataResp.text);
        title = title ?? parsed.title;
        qualities = parsed.qualities;
      }
    }
    if (qualities.length === 0) {
      // shortcut: the pre-2015 poster/dropdown layouts are not ported; those pages are gone from the live site.
      throw new Error("no trailer streams found");
    }

    const movie = safeName(title ?? basename(pageUrl));
    const links = qualities
      .sort((a, b) => b.height - a.height)
      .map((quality) => ({
        url: decodeHtmlEntities(quality.url),
        filename: `${movie}_${quality.height > 0 ? `${quality.height}p` : basename(quality.url)}.${extensionOf(quality.url)}`,
      }));
    return { packageName: movie, links };
  },
});
