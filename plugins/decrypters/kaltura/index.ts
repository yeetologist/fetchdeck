import { defineDecrypterPlugin } from "../../sdk/index.ts";

const EMBED_RE =
  /^https?:\/\/[^/]+\/html5\/html5lib\/v\d+\.\d{1,2}\/mwEmbedFrame\.php\/(?:p|partner_id)\/\d+\/uiconf_id\/\d+\/entry_id\/[A-Za-z0-9_]+/i;

interface FlavorAsset {
  readonly id?: string;
  readonly size?: number;
  readonly width?: number;
  readonly height?: number;
  readonly bitrate?: number;
  readonly fileExt?: string;
}

interface PlayerData {
  readonly entryResult?: {
    readonly meta?: {
      readonly name?: string;
      readonly description?: string;
      readonly dataUrl?: string;
      readonly createdAt?: number;
    };
    readonly contextData?: { readonly flavorAssets?: readonly FlavorAsset[] };
  };
}

/** Extracts the balanced JSON object that starts after `marker` in a script block. */
function jsonAfter(text: string, marker: string): string | null {
  const markerAt = text.indexOf(marker);
  if (markerAt < 0) {
    return null;
  }
  const start = text.indexOf("{", markerAt);
  if (start < 0) {
    return null;
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "kaltura",
    name: "Kaltura player",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: ["^https?://[^/]+/html5/html5lib/v\\d+\\.\\d{1,2}/mwEmbedFrame\\.php/"],
  },

  canHandle(url: string): boolean {
    return EMBED_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const origin = /^(https?:\/\/[^/]+)\//i.exec(url)?.[1];
    const partnerId = /\/(?:partner_id|p)\/(\d+)/i.exec(url)?.[1];
    const entryId =
      /\/entry_id\/([A-Za-z0-9_]+)/i.exec(url)?.[1] ?? /entry_id=([A-Za-z0-9_]+)/i.exec(url)?.[1];
    if (!origin || !partnerId || !entryId) {
      throw new Error("invalid kaltura embed url");
    }

    const resp = await ctx.http.fetch(url);
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("kaltura entry not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`kaltura embed returned HTTP ${resp.status}`);
    }
    const json = jsonAfter(resp.text, "kalturaIframePackageData");
    if (!json) {
      throw new Error("kaltura embed has no player data");
    }
    let data: PlayerData;
    try {
      data = JSON.parse(json) as PlayerData;
    } catch {
      throw new Error("kaltura embed has invalid player data");
    }
    const entry = data.entryResult;
    const meta = entry?.meta;
    const title = meta?.name?.trim();
    if (!title) {
      throw new Error("kaltura entry has no title");
    }
    let sp = /\/sp\/(\d+)\//i.exec(url)?.[1] ?? null;
    if (!sp && meta?.dataUrl) {
      sp = /sp\/(\d+)/i.exec(meta.dataUrl)?.[1] ?? null;
    }
    if (!sp) {
      throw new Error("kaltura entry has no service partner id");
    }

    const flavors = (entry?.contextData?.flavorAssets ?? [])
      .filter(
        (flavor) =>
          flavor.id !== undefined &&
          (flavor.fileExt ?? "").length > 0 &&
          number(flavor.size) > 0 &&
          number(flavor.width) > 0 &&
          number(flavor.height) > 0 &&
          number(flavor.bitrate) > 0,
      )
      .sort((a, b) => number(b.bitrate) - number(a.bitrate));
    const best = flavors[0];
    if (!best?.id) {
      throw new Error("kaltura entry has no downloadable flavor");
    }
    const downloadUrl = `${origin}/p/${partnerId}/sp/${sp}/playManifest/entryId/${entryId}/flavorId/${best.id}/format/url/protocol/http/a.mp4`;
    // shortcut: only the highest-bitrate flavor is returned.
    return {
      packageName: title,
      links: [
        {
          url: downloadUrl,
          filename: `${title}_${best.width}x${best.height}.${best.fileExt}`,
          sizeBytes: number(best.size) * 1024,
        },
      ],
    };
  },
});
