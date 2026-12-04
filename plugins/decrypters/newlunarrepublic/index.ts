import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?newlunarrepublic\\.fr/(?:episodes|films)/[^?#]+(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const VIDEO_RE = /"([^"%]+\.(?:webm|mkv))"/gi;
const SUBTITLE_RE = /"(\/files\/[^"%]+\.(?:srt|vtt))"/gi;
const TITLE_RE = /<title>([^<]*)<\/title>/i;
const SITE_SUFFIX_RE = /\s*-\s*New Lunar Republic\s*$/i;

function filenameFromUrl(rawUrl: string): string {
  const path = rawUrl.split(/[?#]/)[0] ?? "";
  const segment = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function collect(html: string, pattern: RegExp, baseUrl: string): string[] {
  const urls: string[] = [];
  for (const match of html.matchAll(pattern)) {
    const raw = decodeHtmlEntities(match[1].trim());
    const resolved = /^https?:\/\//i.test(raw) ? raw : resolveRelativeUrl(baseUrl, raw);
    if (resolved && !urls.includes(resolved)) {
      urls.push(resolved);
    }
  }
  return urls;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "newlunarrepublic",
    name: "New Lunar Republic",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const target = url.replace(/^http:\/\//i, "https://");
    const resp = await ctx.http.fetch(target);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("episode not found on newlunarrepublic");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`newlunarrepublic returned HTTP ${resp.status}`);
    }
    const pageUrl = resp.finalUrl || target;
    const videos = collect(resp.text, VIDEO_RE, pageUrl);
    if (videos.length === 0) {
      throw new Error("newlunarrepublic page contained no video links");
    }
    const links: DecryptedLink[] = videos.map((videoUrl) => ({
      url: videoUrl,
      filename: filenameFromUrl(videoUrl),
    }));
    for (const subtitleUrl of collect(resp.text, SUBTITLE_RE, pageUrl)) {
      links.push({ url: subtitleUrl, filename: filenameFromUrl(subtitleUrl) });
    }
    const rawTitle = TITLE_RE.exec(resp.text)?.[1];
    const packageName = rawTitle
      ? decodeHtmlEntities(rawTitle).replace(SITE_SUFFIX_RE, "").trim() || undefined
      : undefined;
    return { packageName, links };
  },
});
