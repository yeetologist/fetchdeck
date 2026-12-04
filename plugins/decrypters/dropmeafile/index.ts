import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?dropmeafile\\.com/#([A-Za-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const FALLBACK_API = "https://support2.lsdsoftware.com/dropmeafile";

interface ApiFile {
  readonly id?: string | number;
  readonly name?: string;
}

interface Share {
  readonly files?: readonly ApiFile[];
}

function apiBaseFrom(bundle: string): string {
  return /"(https?:\/\/(?!localhost)[^/"]+\/dropmeafile)"/i.exec(bundle)?.[1] ?? FALLBACK_API;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dropmeafile",
    name: "DropMeAFile",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const folderId = URL_RE.exec(url)?.[1];
    if (!folderId) {
      throw new Error("invalid dropmeafile url");
    }

    const bundle = await ctx.http.fetch("https://dropmeafile.com/js/index.js");
    if (isChallenge(bundle)) {
      throw blockedError();
    }
    const apiBase = apiBaseFrom(bundle.text);

    const shareUrl = `${apiBase}/${folderId}`;
    const resp = await ctx.http.fetch(shareUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("share not found on dropmeafile");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropmeafile returned HTTP ${resp.status}`);
    }

    const share = parseJsonObject<Share>(resp.text, "dropmeafile share");
    const base = resp.finalUrl || shareUrl;
    const links: Array<{ url: string; filename?: string }> = [];
    for (const file of share.files ?? []) {
      const fileId = file.id === undefined ? undefined : String(file.id).trim();
      if (!fileId) {
        continue;
      }
      const name = typeof file.name === "string" ? file.name.trim() : "";
      links.push({
        url: `${base}/${encodeURIComponent(fileId)}`,
        filename: name.length > 0 ? name : undefined,
      });
    }
    if (links.length === 0) {
      throw new Error("dropmeafile share has no files");
    }
    return { links };
  },
});
