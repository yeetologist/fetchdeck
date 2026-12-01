import { decodeHtmlEntities, parseJsonObject, resolveRelativeUrl } from "../../lib/common.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const VIEW_RE =
  /^https?:\/\/(?:\w+\.)?newgrounds\.com\/(art|movies|games)\/view\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/i;
const PROFILE_RE =
  /^https?:\/\/([\w-]+)\.newgrounds\.com\/(art|audio|movies|games)(?:\/view\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+)?\/?$/i;
const IMAGE_RE = /"(https?:\/\/art\.ngfiles\.com\/(?:comments|images|medium_views)\/[^"]+)"/gi;
const ITEM_URL_RE =
  /((?:https?:)?\/\/(?:[\w-]+\.)?newgrounds\.com\/(?:(?:art|portal)\/view|audio\/listen)\/[^<>"']+)/i;
const MAX_PAGES = 10;
const MAX_ART_PAGES = 12;

interface ProfilePage {
  readonly items?: Record<string, readonly string[]>;
  readonly load_more?: string;
  readonly url?: string;
}

function fileName(url: string): string {
  const path = url.split(/[?#]/)[0].replace(/\/+$/, "");
  const segment = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

async function artImages(ctx: HostContext, url: string): Promise<DecryptedLink[]> {
  const resp = await ctx.http.fetch(url);
  if (resp.status === 404 || resp.status === 410) {
    return [];
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`newgrounds art returned HTTP ${resp.status}`);
  }
  const links: DecryptedLink[] = [];
  const seen = new Set<string>();
  for (const match of resp.text.matchAll(IMAGE_RE)) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      links.push({ url: match[1], filename: fileName(match[1]) });
    }
  }
  return links;
}

async function crawlView(ctx: HostContext, url: string) {
  const links = await artImages(ctx, url);
  if (links.length === 0) {
    throw new Error("newgrounds art has no downloadable images");
  }
  const slug = /\/view\/(.+)$/i.exec(url)?.[1]?.replace(/\//g, "_") ?? "newgrounds";
  return { packageName: slug, links };
}

async function crawlProfile(ctx: HostContext, username: string, type: string) {
  const links: DecryptedLink[] = [];
  const seen = new Set<string>();
  let artFetched = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const resp = await ctx.http.fetch(
      `https://${username}.newgrounds.com/${type}?page=${page}&isAjaxRequest=1`,
      {
        headers: {
          Accept: "application/json, text/javascript, */*; q=0.01",
          "X-Requested-With": "XMLHttpRequest",
        },
      },
    );
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("newgrounds profile not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`newgrounds profile returned HTTP ${resp.status}`);
    }
    const data = parseJsonObject<ProfilePage>(resp.text, "newgrounds");
    let count = 0;
    for (const items of Object.values(data.items ?? {})) {
      for (const html of items) {
        count += 1;
        const raw = ITEM_URL_RE.exec(html)?.[1];
        if (!raw) {
          continue;
        }
        const itemUrl = resolveRelativeUrl(
          `https://${username}.newgrounds.com/`,
          raw.startsWith("//") ? `https:${raw}` : raw,
        );
        if (!itemUrl || seen.has(itemUrl)) {
          continue;
        }
        seen.add(itemUrl);
        const title = decodeHtmlEntities(
          /(?:title|alt)\s*=\s*"([^"]+)"/i.exec(html)?.[1] ?? "",
        ).trim();
        if (/\/(?:art|portal)\/view\//i.test(itemUrl)) {
          if (artFetched >= MAX_ART_PAGES) {
            continue;
          }
          artFetched += 1;
          for (const image of await artImages(ctx, itemUrl)) {
            if (!seen.has(image.url)) {
              seen.add(image.url);
              links.push(image);
            }
          }
        } else {
          links.push({ url: itemUrl, filename: title.length > 0 ? title : undefined });
        }
      }
    }
    const next = page + 1;
    if (count === 0 || !(data.load_more ?? "").includes(`page=${next}`) || !data.url) {
      break;
    }
    // shortcut: profile crawls stop after 10 pages.
  }
  if (links.length === 0) {
    throw new Error("newgrounds profile has no items");
  }
  return { packageName: username, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "newgrounds-list",
    name: "Newgrounds lists",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:\\w+\\.)?newgrounds\\.com/(?:art|movies|games)/view/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/?$",
      "^https?://[\\w-]+\\.newgrounds\\.com/(?:art|audio|movies|games)/?$",
    ],
  },

  canHandle(url: string): boolean {
    if (VIEW_RE.test(url)) {
      return true;
    }
    const name = PROFILE_RE.exec(url)?.[1];
    return name !== undefined && name.toLowerCase() !== "www";
  },

  async decryptLinks(ctx, url) {
    if (VIEW_RE.test(url)) {
      return crawlView(ctx, url);
    }
    const profile = PROFILE_RE.exec(url);
    if (profile) {
      return crawlProfile(ctx, profile[1], profile[2]);
    }
    throw new Error("unsupported newgrounds url");
  },
});
