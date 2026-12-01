import { decodeHtmlEntities } from "../../lib/common.ts";
import { defineDecrypterPlugin } from "../../sdk/index.ts";

const AUDIO_PAGE_RE = /^https?:\/\/(?:[a-z0-9]+\.)?rozhlas\.cz\/([a-z0-9-]+)-(\d+)(?:[/?#].*)?$/i;

interface AudioSource {
  readonly url?: string;
}

interface PlaylistItem {
  readonly title?: string;
  readonly audioLinks?: readonly AudioSource[];
}

interface PlayerData {
  readonly data?: { readonly playlist?: readonly PlaylistItem[] };
}

function extractSlug(url: string): string | null {
  const match = AUDIO_PAGE_RE.exec(url);
  if (!match) {
    return null;
  }
  return `${match[1]}-${match[2]}`;
}

function parsePlaylist(html: string): readonly PlaylistItem[] {
  const attr = /data-player='([\s\S]*?)'/.exec(html) ?? /data-player="([\s\S]*?)"/.exec(html);
  if (!attr) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(decodeHtmlEntities(attr[1]));
    if (parsed === null || typeof parsed !== "object") {
      return [];
    }
    const playlist = (parsed as PlayerData).data?.playlist;
    return Array.isArray(playlist) ? playlist : [];
  } catch {
    return [];
  }
}

function pageTitle(html: string): string | undefined {
  const match = /property="og:title"\s+content="([^"]*)"/i.exec(html);
  const raw = match?.[1]?.trim();
  return raw ? decodeHtmlEntities(raw) : undefined;
}

function extensionOf(url: string, fallback: string): string {
  const path = url.split(/[?#]/)[0];
  const match = /\.([A-Za-z0-9]{2,5})$/.exec(path);
  return match ? match[1].toLowerCase() : fallback;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "rozhlas",
    name: "Rozhlas",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:[a-z0-9]+\\.)?rozhlas\\.cz/[a-z0-9-]+-[0-9]+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    return extractSlug(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const slug = extractSlug(url);
    if (!slug) {
      throw new Error("invalid rozhlas url");
    }

    const resp = await ctx.http.fetch(url);
    if (resp.status === 404) {
      throw new Error("rozhlas page not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`rozhlas returned HTTP ${resp.status}`);
    }
    const html = resp.text;
    const pageName = pageTitle(html) ?? slug;
    const links: { url: string; filename: string }[] = [];
    const seen = new Set<string>();

    const add = (target: string, filename: string): void => {
      if (seen.has(target)) {
        return;
      }
      seen.add(target);
      links.push({ url: target, filename });
    };

    // The page player carries one playlist entry per track with its download/stream sources.
    for (const item of parsePlaylist(html)) {
      const trackTitle = (item.title ?? "").trim() || slug;
      const sources = (item.audioLinks ?? [])
        .map((source) => source.url)
        .filter((source): source is string => typeof source === "string" && source.length > 0)
        // DASH manifests cannot be fetched by the download core.
        .filter((source) => !source.split(/[?#]/)[0].toLowerCase().endsWith(".mpd"));
      sources.forEach((source, index) => {
        const m3u8 = source.split(/[?#]/)[0].toLowerCase().endsWith(".m3u8");
        const ext = m3u8 ? "m4a" : extensionOf(source, "mp3");
        const suffix = sources.length > 1 ? `_${index + 1}` : "";
        add(source, `${trackTitle}${suffix}.${ext}`);
      });
    }

    // Older pages embed the audio id only; the mp3 sits next to it on the media host.
    for (const match of html.matchAll(/https?:\/\/prehravac\.rozhlas\.cz\/audio\/(\d+)/g)) {
      add(`https://media.rozhlas.cz/_audio/${match[1]}.mp3`, `${pageName}.mp3`);
    }
    // Single podcast episodes link the mp3 directly.
    const direct =
      /"(https?:\/\/[a-z0-9.]*rozhlas\.cz\/sites\/default\/files\/audios\/[a-f0-9]+\.mp3[^"]*)"/i.exec(
        html,
      )?.[1];
    if (direct) {
      add(decodeHtmlEntities(direct), `${pageName}.mp3`);
    }

    if (links.length === 0) {
      throw new Error("no rozhlas audio found");
    }
    return { packageName: pageName, links };
  },
});
