import { decodeHtmlEntities } from "../../lib/common.ts";
import { fetchPage } from "../../lib/tube.ts";
import { correctXhUrl, XH_HEADERS, XH_HOSTS, xhInitials } from "../../lib/xhamster.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const LISTS =
  "(?:photos/gallery/[0-9A-Za-z_/-]+-\\d+|my/favorites/videos(?:/[a-f0-9]{24}-[\\w-]+)?|playlists/[\\w-]+-[a-f0-9]{24}|users/(?:profiles/)?[^/?#]+(?:/(?:videos|favorites/videos|photos|shorts|moments))?|(?:[^/]+/)?(?:channels|pornstars|creators|celebrities)/[^/?#]+(?:/(?:photos|shorts|moments))?)";
const URL_RE = new RegExp(`^https?://(?:[a-z0-9-]+\\.)?${XH_HOSTS}/${LISTS}/?(?:[?#].*)?$`, "i");
const GALLERY_RE = /\/photos\/gallery\/([0-9A-Za-z_/-]+)-(\d+)/i;
const MAX_PAGES = 50;

type Json = Record<string, unknown>;

function nextPage(html: string): string | undefined {
  const href = /href="([^"]+)" rel="next"/.exec(html)?.[1];
  return href ? decodeHtmlEntities(href) : undefined;
}

function pageTitle(html: string): string | undefined {
  const t = /<title[^>]*>\s*([^<]*?)\s*(?:[-|]\s*xHamster[^<]*)?<\/title>/i.exec(html)?.[1];
  return t
    ? decodeHtmlEntities(t)
        .replace(/:\s*\d+\s*(?:Nude\s+)?Pics$/i, "")
        .trim()
    : undefined;
}

/** Image URLs of one gallery page: current `galleryPage.photoItems`, older pages a `"photos":[...]` array. */
function galleryImages(html: string, galleryId: string): string[] {
  const items = (xhInitials(html)?.galleryPage as Json | undefined)?.photoItems;
  if (Array.isArray(items)) {
    return (items as Json[]).map((p) => p.imgSrc).filter((u): u is string => typeof u === "string");
  }
  const legacy = /"photos":(\[\{.*?\}\])/.exec(html)?.[1];
  if (!legacy) return [];
  try {
    return (JSON.parse(legacy) as Json[])
      .filter((p) => p.galleryID === undefined || String(p.galleryID) === galleryId)
      .map((p) => p.imageURL)
      .filter((u): u is string => typeof u === "string");
  } catch {
    return [];
  }
}

async function crawlGallery(ctx: HostContext, url: string) {
  const [, slug = "gallery", galleryId = ""] = GALLERY_RE.exec(url) ?? [];
  let page = await fetchPage(ctx, url, "xhamster", XH_HEADERS);
  if (
    !page ||
    /Sorry, no photos found|error">\s*Gallery not found\s*<|>\s*Page Not Found\s*</.test(page.text)
  ) {
    throw new Error("xhamster gallery not found");
  }
  if (/>\s*This gallery is visible for/.test(page.text))
    throw new Error("xhamster gallery: account required");
  if (/>\s*This gallery (?:needs|requires) password\s*</.test(page.text)) {
    throw new Error("xhamster gallery is password protected");
  }
  const total = Number.parseInt(/"photosCount":(\d+)/.exec(page.text)?.[1] ?? "0", 10);
  const name = `${pageTitle(page.text) ?? slug.replace(/-/g, " ").trim()}_${galleryId}`;
  const seen = new Set<string>();
  for (let n = 0; page && n < MAX_PAGES; n++) {
    const before = seen.size;
    for (const img of galleryImages(page.text, galleryId)) seen.add(img);
    const next = nextPage(page.text);
    if (!next || seen.size === before || (total > 0 && seen.size >= total)) break;
    page = await fetchPage(ctx, next, "xhamster", XH_HEADERS);
  }
  if (seen.size === 0) throw new Error("xhamster gallery has no images");
  const width = String(total || seen.size).length;
  const links: DecryptedLink[] = [...seen].map((img, i) => ({
    url: img,
    filename: `${String(i + 1).padStart(width, "0")}_${total || seen.size}${/\.(\w{3,4})(?:\?|$)/.exec(img)?.[0]?.replace(/\?$/, "") ?? ".jpg"}`,
  }));
  return { packageName: name, links };
}

/** `pageURL`s of the page's main video list (`videoThumbProps`), skipping related/side lists. */
function videoUrls(json: unknown, path = ""): string[] {
  if (!json || typeof json !== "object" || /additionalItems|related|trending/i.test(path))
    return [];
  const out: string[] = [];
  for (const [key, value] of Object.entries(json as Json)) {
    if (key === "videoThumbProps" && Array.isArray(value)) {
      for (const v of value as Json[]) if (typeof v.pageURL === "string") out.push(v.pageURL);
    } else {
      out.push(...videoUrls(value, `${path}/${key}`));
    }
  }
  return out;
}

async function crawlVideos(ctx: HostContext, url: string) {
  let page = await fetchPage(ctx, url, "xhamster", XH_HEADERS);
  if (!page) throw new Error("xhamster profile/list not found");
  if (/>This profile is visible to friends only/.test(page.text)) {
    throw new Error("xhamster: profile visible to friends only");
  }
  const name = pageTitle(page.text);
  const seen = new Set<string>();
  for (let n = 0; page && n < MAX_PAGES; n++) {
    const before = seen.size;
    for (const v of videoUrls(xhInitials(page.text))) {
      if (!/\/videos\/(?:[a-f0-9]{24}-watch-later|eu$|friends$)/i.test(v)) seen.add(v);
    }
    const next = nextPage(page.text);
    if (!next || seen.size === before) break;
    page = await fetchPage(ctx, next, "xhamster", XH_HEADERS);
  }
  if (seen.size === 0) throw new Error("xhamster list has no videos");
  return { packageName: name, links: [...seen] };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "xhamster-gallery",
    name: "xHamster galleries and lists",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_RE.source],
  },
  canHandle: (url) => URL_RE.test(url),
  decryptLinks(ctx, rawUrl) {
    const url = correctXhUrl(rawUrl);
    // shortcut: user/creator photo and shorts tabs are crawled as video lists only, not expanded into galleries.
    return GALLERY_RE.test(url) ? crawlGallery(ctx, url) : crawlVideos(ctx, url);
  },
});
