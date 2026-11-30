import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const NORMAL_PATTERN =
  "^https?://(?:www\\.)?sketchfab\\.com/3d-models/[a-z0-9-]+-([a-f0-9]{32})(?:[/?#].*)?$";
const EMBED_PATTERN =
  "^https?://(?:www\\.)?sketchfab\\.com/models/([a-f0-9]{32})/embed(?:[/?#].*)?$";
const NORMAL_RE = new RegExp(NORMAL_PATTERN, "i");
const EMBED_RE = new RegExp(EMBED_PATTERN, "i");

const ASSET_EXT_RE = /\.(?:binz|bin\.gz|png|jpe?g|zip)$/i;

function extractHash(url: string): string | null {
  return EMBED_RE.exec(url)?.[1] ?? NORMAL_RE.exec(url)?.[1] ?? null;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "sketchfab",
    name: "Sketchfab",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [NORMAL_PATTERN, EMBED_PATTERN],
  },

  canHandle(url: string): boolean {
    return extractHash(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const modelHash = extractHash(url);
    if (!modelHash) {
      throw new Error("invalid sketchfab url");
    }

    const embedUrl = `https://sketchfab.com/models/${modelHash}/embed?autostart=1&internal=1&tracking=0&ui_ar=0&ui_infos=0&ui_snapshots=1&ui_stop=0&ui_theatre=1&ui_watermark=0`;
    const resp = await ctx.http.fetch(embedUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("sketchfab model not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`sketchfab returned HTTP ${resp.status}`);
    }

    const rawTitle = ctx.html.select(resp.text, ".model-name__label")[0]?.text.trim();
    const packageName = rawTitle ? decodeHtmlEntities(rawTitle) : modelHash;

    const seen = new Set<string>();
    const links: DecryptedLink[] = [];

    const osgMatch = /(https?:\/\/[^"'#;\s]+file\.osgjs\.gz)/i.exec(resp.text);
    if (osgMatch) {
      const osgUrl = resolveRelativeUrl(embedUrl, decodeHtmlEntities(osgMatch[1]));
      if (osgUrl && !seen.has(osgUrl)) {
        seen.add(osgUrl);
        links.push({ url: osgUrl, filename: `${packageName}_file.osgjs.gz` });
        const binUrl = osgUrl.replace(/file\.osgjs\.gz$/i, "model_file.bin.gz");
        if (!seen.has(binUrl)) {
          seen.add(binUrl);
          links.push({ url: binUrl, filename: `${packageName}_model_file.bin.gz` });
        }
      }
    }

    const prefetchedMatch =
      /<div[^>]+id=["']js-dom-data-prefetched-data["'][^>]*><!--([\s\S]*?)--><\/div>/i.exec(
        resp.text,
      );
    if (prefetchedMatch) {
      const decoded = decodeHtmlEntities(prefetchedMatch[1]);
      const urlRe = /https?:\/\/[^\s"'<>\\]+/gi;
      for (let m = urlRe.exec(decoded); m !== null; m = urlRe.exec(decoded)) {
        const candidate = m[0];
        if (!ASSET_EXT_RE.test(candidate) || seen.has(candidate)) {
          continue;
        }
        seen.add(candidate);
        links.push(candidate);
      }
    }

    if (links.length === 0) {
      throw new Error("no downloadable model assets found on sketchfab");
    }

    return { packageName, links };
  },
});
