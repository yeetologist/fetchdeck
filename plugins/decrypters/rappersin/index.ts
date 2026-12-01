import { decodeHtmlEntities } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?rappers\\.in/(track|album)/([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface SongEntry {
  readonly name?: string;
  readonly url?: string;
}

interface LdJsonAudio {
  readonly name?: string;
  readonly contentUrl?: string;
}

function ensureMp3Ext(name: string): string {
  const clean = decodeHtmlEntities(name).trim();
  return /\.mp3$/i.test(clean) ? clean : `${clean}.mp3`;
}

async function crawlTrack(
  ctx: HostContext,
  trackUrl: string,
): Promise<Array<{ url: string; filename: string }>> {
  const resp = await ctx.http.fetch(trackUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || (resp.finalUrl ?? "").endsWith("/404")) {
    throw new Error("rappers.in track not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rappers.in returned HTTP ${resp.status}`);
  }

  const out: Array<{ url: string; filename: string }> = [];
  const songsMatch = /var\s+songsObject\s*=\s*(\[[\s\S]*?\])\s*;/.exec(resp.text);
  if (songsMatch?.[1]) {
    try {
      const normalized = songsMatch[1].replace(/,\s*([\]}])/g, "$1");
      const parsed = JSON.parse(normalized) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === "object") {
            const entry = item as SongEntry;
            const mediaUrl = entry.url?.trim() ?? "";
            const name = entry.name?.trim() ?? "";
            if (/^https?:\/\//i.test(mediaUrl)) {
              out.push({
                url: mediaUrl,
                filename: ensureMp3Ext(name || "track"),
              });
            }
          }
        }
      }
    } catch {
      // Fall through to application/ld+json.
    }
  }

  if (out.length === 0) {
    for (const el of ctx.html.select(resp.text, 'script[type="application/ld+json"]')) {
      const raw = el.text.trim();
      if (!raw) {
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const ld = parsed as LdJsonAudio;
          const contentUrl = ld.contentUrl?.trim() ?? "";
          if (/^https?:\/\//i.test(contentUrl)) {
            out.push({
              url: contentUrl,
              filename: ensureMp3Ext(ld.name?.trim() || "track"),
            });
            break;
          }
        }
      } catch {
        // Try next ld+json block.
      }
    }
  }

  if (out.length === 0) {
    throw new Error("rappers.in track media not found");
  }
  return out;
}

async function crawlAlbum(
  ctx: HostContext,
  albumUrl: string,
): Promise<{ packageName?: string; links: DecryptedLink[] }> {
  const resp = await ctx.http.fetch(albumUrl);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410 || (resp.finalUrl ?? "").endsWith("/404")) {
    throw new Error("rappers.in album not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`rappers.in returned HTTP ${resp.status}`);
  }

  const trackIds: string[] = [];
  const seen = new Set<string>();
  for (const match of resp.text.matchAll(/playSong\('([A-Za-z0-9]+)'\)/g)) {
    const id = match[1];
    if (!seen.has(id)) {
      seen.add(id);
      trackIds.push(id);
    }
  }
  if (trackIds.length === 0) {
    throw new Error("rappers.in album tracks not found");
  }

  const artist = ctx.html.select(resp.text, ".al_artist a")[0]?.text.trim();
  const title = /data-load="album\/[A-Za-z0-9]+"[^>]*>([^<]+)<\/a>/i.exec(resp.text)?.[1]?.trim();
  const packageName =
    artist && title ? `${decodeHtmlEntities(artist)} - ${decodeHtmlEntities(title)}` : undefined;

  const padLen = String(trackIds.length).length;
  const links: DecryptedLink[] = [];
  for (let i = 0; i < trackIds.length; i++) {
    const tracks = await crawlTrack(ctx, `https://rappers.in/track/${trackIds[i]}`);
    for (const track of tracks) {
      const filename =
        tracks.length === 1
          ? `${String(i + 1).padStart(padLen, "0")}.${track.filename}`
          : track.filename;
      links.push({ url: track.url, filename });
    }
  }

  return { packageName, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "rappersin",
    name: "rappers.in",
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
      throw new Error("invalid rappers.in url");
    }
    const kind = match[1].toLowerCase();
    const id = match[2];
    if (kind === "track") {
      const tracks = await crawlTrack(ctx, `https://rappers.in/track/${id}`);
      return { links: tracks };
    }
    return crawlAlbum(ctx, `https://rappers.in/album/${id}`);
  },
});
