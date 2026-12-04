import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import type { HostContext } from "../../sdk/index.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?festivalohnebands\\.de/bilder/(?:([\\w-]+)/)?.*$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const SINGLE_RE = /^https?:\/\/(?:www\.)?festivalohnebands\.de\/bilder\/[\w-]+\/(?:[/?#].*)?$/i;
const BILDER = "https://festivalohnebands.de/bilder/";

interface GridSettings {
  readonly action?: string;
  readonly tag?: string;
  readonly page_id?: number | string;
  readonly style?: string;
  readonly shortcode_id?: string | number;
  readonly items_per_page?: number | string;
}

function gridBodies(html: string, nonce: string): string[] {
  const bodies: string[] = [];
  for (const match of html.matchAll(/data-vc-grid-settings="([^"]+)"/gi)) {
    let settings: GridSettings;
    try {
      settings = parseJsonObject<GridSettings>(
        decodeHtmlEntities(match[1]),
        "festivalohnebands grid settings",
      );
    } catch {
      continue;
    }
    if (!settings.action || !settings.tag || settings.page_id === undefined) {
      continue;
    }
    const fields: Array<[string, string]> = [
      ["action", settings.action],
      ["vc_action", "vc_get_vc_grid_data"],
      ["tag", settings.tag],
      ["data[visible_pages]", "5"],
      ["data[page_id]", String(settings.page_id)],
      ["data[style]", String(settings.style ?? "")],
      ["data[action]", settings.action],
      ["data[shortcode_id]", String(settings.shortcode_id ?? "")],
      ["data[items_per_page]", String(settings.items_per_page ?? "")],
      ["data[tag]", settings.tag],
      ["vc_post_id", String(settings.page_id)],
      ["_vcnonce", nonce],
    ];
    bodies.push(
      fields
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
        .join("&"),
    );
  }
  return bodies;
}

function uploadPaths(html: string): string[] {
  const paths: string[] = [];
  for (const match of html.matchAll(/(\/wp-content\/uploads\/[^<>"'\s]+)/gi)) {
    const path = match[1];
    if (!/[.](?:jpe?g|png|webp|gif|avif)$/i.test(path)) {
      continue;
    }
    if (!paths.includes(path)) {
      paths.push(path);
    }
  }
  return paths;
}

async function crawlGallery(ctx: HostContext, pageUrl: string): Promise<string[]> {
  const resp = await ctx.http.fetch(pageUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error("gallery not found on festivalohnebands.de");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`festivalohnebands.de returned HTTP ${resp.status}`);
  }
  const nonce = /data-vc-public-nonce="([^"]+)"/i.exec(resp.text)?.[1] ?? "";
  const bodies = gridBodies(resp.text, nonce);
  const images: string[] = [];
  for (const body of bodies) {
    const next = await ctx.http.fetch("https://festivalohnebands.de/wp-admin/admin-ajax.php", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Origin: "https://festivalohnebands.de",
        Referer: pageUrl,
      },
      body,
    });
    if (isChallenge(next)) {
      throw blockedError();
    }
    if (next.status < 200 || next.status >= 300) {
      throw new Error(`festivalohnebands.de ajax returned HTTP ${next.status}`);
    }
    for (const path of uploadPaths(next.text)) {
      if (!images.includes(path)) {
        images.push(path);
      }
    }
  }
  if (bodies.length === 0) {
    for (const path of uploadPaths(resp.text)) {
      if (!images.includes(path)) {
        images.push(path);
      }
    }
  }
  return images;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "festivalohnebands",
    name: "Festival Ohne Bands",
    version: "0.1.1",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid festivalohnebands.de url");
    }
    const slug = match[1];
    if (!slug) {
      const index = await ctx.http.fetch(BILDER);
      if (isChallenge(index)) {
        throw blockedError();
      }
      if (index.status < 200 || index.status >= 300) {
        throw new Error(`festivalohnebands.de returned HTTP ${index.status}`);
      }
      const galleries: string[] = [];
      for (const anchor of ctx.html.select(index.text, "a[href]")) {
        const href = anchor.attrs.href?.trim();
        if (!href) {
          continue;
        }
        const absolute = resolveRelativeUrl(index.finalUrl || BILDER, decodeHtmlEntities(href));
        if (!absolute) {
          continue;
        }
        const clean = absolute.split("#")[0];
        if (SINGLE_RE.test(clean) && !galleries.includes(clean)) {
          galleries.push(clean);
        }
      }
      if (galleries.length === 0) {
        throw new Error("festivalohnebands.de has no galleries");
      }
      return galleries;
    }

    const images = await crawlGallery(ctx, `${BILDER}${slug}/`);
    if (images.length === 0) {
      throw new Error("festivalohnebands.de gallery has no images");
    }
    const year = /bilder.*(\d{4})/i.exec(slug)?.[1];
    const label = year ?? slug.replace(/-/g, " ");
    return {
      packageName: `FoB - ${label}`,
      links: images.map((path) => ({ url: `https://festivalohnebands.de${path}` })),
    };
  },
});
