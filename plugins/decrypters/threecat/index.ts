import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const CAT_RE = /^https?:\/\/(?:www\.)?3cat\.cat\/.+\/(audio|video)\/(\d+)\//i;

interface MediaFile {
  readonly file?: string;
  readonly label?: string;
}

interface MediaResponse {
  readonly informacio?: {
    readonly titol?: string;
    readonly programa?: string;
    readonly descripcio?: string;
  };
  readonly media?: {
    readonly url?: readonly MediaFile[];
  };
  readonly imatges?: {
    readonly url?: string;
  };
}

function extractMediaId(url: string): { type: string; id: string } | null {
  const match = CAT_RE.exec(url);
  if (!match) return null;
  return { type: match[1], id: match[2] };
}

function parseJson<T>(text: string): T {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object") {
    return parsed as T;
  }
  throw new Error("3cat returned invalid JSON");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "threecat",
    name: "3Cat",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?3cat\\.cat/.+/(?:audio|video)/\\d+/"],
  },

  canHandle(url: string): boolean {
    return CAT_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url: string) {
    const parsed = extractMediaId(url);
    if (!parsed) {
      throw new Error("invalid 3cat url");
    }

    const apiUrl = `https://dinamics.ccma.cat/pvideo/media.jsp?media=${parsed.type}&version=0s&idint=${parsed.id}`;
    const resp = await ctx.http.fetch(apiUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status !== 200) {
      throw new Error(`3cat API returned HTTP ${resp.status}`);
    }

    const data = parseJson<MediaResponse>(resp.text);

    const links: Array<{ url: string; filename?: string }> = [];

    // Video/audio media URLs.
    const mediaUrls = data.media?.url ?? [];
    for (const m of mediaUrls) {
      if (m.file) {
        links.push({ url: m.file });
      }
    }

    // Thumbnail.
    if (data.imatges?.url) {
      links.push({ url: data.imatges.url });
    }

    if (links.length === 0) {
      throw new Error("no media found for 3cat content");
    }

    const title = data.informacio?.titol?.trim() || `${parsed.type}_${parsed.id}`;
    const program = data.informacio?.programa?.trim();
    const pkgName = program ? `${program} - ${title}` : title;

    return { packageName: pkgName, links };
  },
});
