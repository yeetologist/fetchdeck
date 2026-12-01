import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const ITEM_URL_RE =
  /^https?:\/\/(?:[\w.]+\.)?archive\.org\/(?:details|download|embed|stream|metadata)\/(@?[A-Za-z0-9\-_.]{2,})(?:\/(.*))?$/i;
const METADATA_BASE = "https://archive.org/metadata/";

interface ItemFile {
  readonly name?: string;
  readonly source?: string;
  readonly format?: string;
  readonly old_version?: string;
  readonly private?: string;
  readonly size?: string | number;
}

interface ItemMetadata {
  readonly files?: readonly ItemFile[];
  readonly metadata?: { readonly mediatype?: string; readonly identifier?: string };
}

function encodePath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function lastSegment(path: string): string {
  const segments = path.split("/");
  return segments[segments.length - 1];
}

/** Thumbnails, torrent/xml descriptors and superseded versions are not part of the item. */
function isWantedFile(file: ItemFile): boolean {
  if (file.old_version === "true") {
    return false;
  }
  if ((file.format ?? "").toLowerCase() === "thumbnail") {
    return false;
  }
  if ((file.source ?? "").toLowerCase() === "metadata") {
    return false;
  }
  return !(file.name ?? "").endsWith("__ia_thumb.jpg");
}

async function fetchMetadata(ctx: HostContext, identifier: string): Promise<ItemMetadata> {
  const resp = await ctx.http.fetch(`${METADATA_BASE}${encodeURIComponent(identifier)}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    throw new Error("archive.org item not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`archive.org metadata returned HTTP ${resp.status}`);
  }
  return parseJsonObject<ItemMetadata>(resp.text, "archive.org metadata");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "archive-org-crawler",
    name: "Archive.org Items",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:[\\w.]+\\.)?archive\\.org/(?:details|download|embed|stream|metadata)/@?[A-Za-z0-9\\-_.]{2,}(?:/.*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return ITEM_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = ITEM_URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid archive.org url");
    }
    const identifier = match[1];
    if (identifier.startsWith("@")) {
      // shortcut: uploader profile pages, upgrade to the profile listing once someone asks for it.
      throw new Error("archive.org uploader profiles are not crawled yet");
    }
    const subpath = match[2] ? decodeURIComponent(match[2]).replace(/\/+$/, "") : "";

    const metadata = await fetchMetadata(ctx, identifier);
    const files = metadata.files ?? [];
    if (files.length === 0) {
      throw new Error("archive.org item not found");
    }
    if ((metadata.metadata?.mediatype ?? "").toLowerCase() === "collection") {
      // shortcut: collections are crawled through the site search API, upgrade when a collection item is requested.
      throw new Error("archive.org collections are not crawled yet");
    }

    const links: DecryptedLink[] = [];
    for (const file of files) {
      const name = file.name;
      if (!name || !isWantedFile(file)) {
        continue;
      }
      if (subpath.length > 0 && name !== subpath && !name.startsWith(`${subpath}/`)) {
        continue;
      }
      const size = typeof file.size === "number" ? file.size : Number.parseInt(file.size ?? "", 10);
      links.push({
        url: `https://archive.org/download/${identifier}/${encodePath(name)}`,
        filename: lastSegment(name),
        sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined,
      });
    }

    return {
      packageName: subpath.length > 0 ? `${identifier}/${subpath}` : identifier,
      links,
    };
  },
});
