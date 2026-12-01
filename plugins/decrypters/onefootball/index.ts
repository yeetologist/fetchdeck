import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CLIP_RE =
  /^https?:\/\/(?:tv\.)?(?:www\.)?onefootball\.(?:com|tv)\/(?:([a-z]{2})\/)?clips\/([A-Za-z0-9]+)/i;
const API_BASE = "https://onefootball.com/proxy-web-experience";

interface PlaylistSource {
  readonly src?: string;
}

interface PlaylistItem {
  readonly poster?: string;
  readonly sources?: readonly PlaylistSource[];
}

interface VideoResponse {
  readonly title?: string;
  readonly videojsPlayer?: {
    readonly playlist?: readonly PlaylistItem[];
  };
}

function extractClipId(url: string): { lang: string; clipId: string } | null {
  const match = CLIP_RE.exec(url);
  if (!match) return null;
  return { lang: match[1] || "es", clipId: match[2] };
}

function parseJson<T>(text: string): T {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // handled below
  }
  throw new Error("onefootball returned invalid JSON");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "onefootball",
    name: "Onefootball",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:tv\\.)?(?:www\\.)?onefootball\\.(?:com|tv)/(?:[a-z]{2}/)?clips/[A-Za-z0-9]+",
    ],
  },

  canHandle(url: string): boolean {
    return extractClipId(url) !== null;
  },

  async decryptLinks(ctx: HostContext, url: string) {
    const parsed = extractClipId(url);
    if (!parsed) {
      throw new Error("invalid onefootball clip url");
    }

    const apiUrl = `${API_BASE}/${parsed.lang}/tv-hub/videos/${parsed.clipId}`;
    const resp = await ctx.http.fetch(apiUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.text === "null") {
      throw new Error("clip not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`onefootball API returned HTTP ${resp.status}`);
    }

    const data = parseJson<VideoResponse>(resp.text);
    const playlist = data.videojsPlayer?.playlist ?? [];

    const links: Array<{ url: string; filename?: string }> = [];
    for (const item of playlist) {
      if (item.poster) {
        links.push({ url: item.poster });
      }
      for (const source of item.sources ?? []) {
        if (source.src) {
          links.push({ url: source.src });
        }
      }
    }

    if (links.length === 0) {
      throw new Error("no media found in onefootball clip");
    }

    const pkg = data.title?.trim() || parsed.clipId;
    return { packageName: pkg, links };
  },
});
