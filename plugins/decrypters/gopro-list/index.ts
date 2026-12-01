import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const COLLECTION_RE = /^https?:\/\/(?:www\.)?gopro\.com\/v\/([A-Za-z0-9]+)\/?(?:([A-Za-z0-9]+))?$/i;

interface CollectionMedia {
  readonly id?: string;
  readonly type?: string;
  readonly filename?: string;
}

interface ReflectData {
  readonly collectionTitle?: string;
  readonly collectionMedia?: readonly CollectionMedia[];
}

function extractCollectionIds(url: string): { collectionId: string; mediaId?: string } | null {
  const match = COLLECTION_RE.exec(url);
  if (!match) return null;
  return { collectionId: match[1], mediaId: match[2] || undefined };
}

function parseJson(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  throw new Error("gopro returned invalid JSON");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "gopro-list",
    name: "GoPro Collection Crawler",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://(?:www\\.)?gopro\\.com/v/[A-Za-z0-9]+(?:/[A-Za-z0-9]+)?$"],
  },

  canHandle(url: string): boolean {
    return COLLECTION_RE.test(url);
  },

  async decryptLinks(ctx: HostContext, url: string) {
    const parsed = extractCollectionIds(url);
    if (!parsed) throw new Error("invalid gopro collection url");

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) throw blockedError();
    if (resp.status === 404) throw new Error("collection not found");
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`gopro returned HTTP ${resp.status}`);
    }

    // Extract `window.__reflectData = {...}` JSON.
    const reflectMatch = resp.text.match(/window\.__reflectData\s*=\s*(\{[\s\S]*?\});/);
    if (!reflectMatch) throw new Error("no collection data found");

    let data: ReflectData;
    try {
      const raw = parseJson(reflectMatch[1]);
      data = {
        collectionTitle: raw.collectionTitle as string | undefined,
        collectionMedia: raw.collectionMedia as CollectionMedia[] | undefined,
      };
    } catch {
      throw new Error("invalid collection data");
    }

    const media = data.collectionMedia;
    if (!media || media.length === 0) throw new Error("collection is empty");

    // If a specific media ID was requested, filter to it.
    const filtered = parsed.mediaId ? media.filter((m) => m.id === parsed.mediaId) : media;

    if (filtered.length === 0) throw new Error("media not found in collection");

    const pkgTitle = data.collectionTitle?.trim() || `GoPro ${parsed.collectionId}`;

    const links = filtered
      .filter((m) => typeof m.id === "string" && m.id.length > 0)
      .map((m) => {
        // shortcut: emit downloadfree link; premium variant detection would need API auth.
        const variantId = "source";
        return {
          url: `https://gopro.com/downloadfree/${m.id}/${variantId}`,
          filename: m.filename || undefined,
        };
      });

    return { packageName: pkgTitle, links };
  },
});
