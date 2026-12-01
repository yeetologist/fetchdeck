import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?mixlr\\.com/[a-z0-9\\-]+/[a-z0-9\\-]+(?:/[a-z0-9\\-]+/?|\\?page=\\d+)?/?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const INVALID_RE = /mixlr\.com\/.+\/(?:embed|chat|crowd)/i;
const TITLE_RE = /<title>([^<]*)<\/title>/i;
const SAVED_RE = /var\s+savedBroadcast\s*=\s*(\{[\s\S]+?\});/;
const LIST_RE = /var\s+broadcasts\s*=\s*(\[[\s\S]+?\]);/;

interface Broadcast {
  readonly username?: string;
  readonly title?: string;
  readonly slug?: string;
  readonly started_at?: string;
  readonly saved_at?: string;
  readonly streams?: { readonly http?: { readonly url?: string } };
}

function filenameFor(entry: Broadcast): string | null {
  const url = entry.streams?.http?.url;
  const username = entry.username;
  let title = entry.title;
  if (!url || !username || !title) {
    return null;
  }
  // Some artists reuse one title per show; the slug's trailing sequence number keeps files apart.
  if (entry.slug) {
    const slugParts = entry.slug.split("-");
    const titleParts = title
      .toLowerCase()
      .replace(/[\\!,./]/g, "")
      .replace(/\s+/g, "-")
      .split("-");
    if (slugParts.length === titleParts.length + 1) {
      title += ` ${slugParts[slugParts.length - 1]}`;
    }
  }
  const date = (entry.started_at ?? entry.saved_at ?? "").slice(0, 10);
  return `${username} - ${date} ${title}.mp3`;
}

async function fetchPage(
  ctx: HostContext,
  url: string,
): Promise<{ html: string; finalUrl: string }> {
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("mixlr page not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mixlr returned HTTP ${resp.status}`);
  }
  return { html: resp.text, finalUrl: resp.finalUrl };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mixlr",
    name: "Mixlr",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url) && !INVALID_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const { html, finalUrl } = await fetchPage(ctx, url);
    const showreel = finalUrl.endsWith("showreel/") || finalUrl.includes("?page=");
    const raw = showreel ? LIST_RE.exec(html)?.[1] : SAVED_RE.exec(html)?.[1];
    if (!raw) {
      throw new Error("no broadcasts found on this mixlr page");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("mixlr returned invalid broadcast data");
    }
    const entries = (Array.isArray(parsed) ? parsed : [parsed]) as Broadcast[];
    const links = entries.flatMap((entry) => {
      const streamUrl = entry.streams?.http?.url;
      const filename = filenameFor(entry);
      return streamUrl && filename ? [{ url: streamUrl, filename }] : [];
    });
    if (links.length === 0) {
      throw new Error("no broadcasts found on this mixlr page");
    }
    const title = TITLE_RE.exec(html)?.[1]?.trim();
    const cleaned = title
      ? decodeHtmlEntities(
          showreel ? title.replace(" | Mixlr", "") : title.replace(" broadcast live on Mixlr.", ""),
        ).trim()
      : undefined;
    return { packageName: cleaned && cleaned.length > 0 ? cleaned : undefined, links };
  },
});
