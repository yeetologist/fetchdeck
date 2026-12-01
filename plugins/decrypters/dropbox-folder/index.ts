import { resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const FOLDER_URL_RE =
  /^https?:\/\/(?:www\.)?(?:dropbox\.com|dl\.dropboxusercontent\.com)\/(?:sh|scl\/fo|sc)\/.+$/i;
const PREFETCH_MARKER = 'REGISTER_SHARED_LINK_FOLDER_PRELOAD_HANDLER"].responseReceived("';

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The page inlines its first folder listing as a JS-escaped JSON string. */
function prefetchJson(page: string): JsonObject | null {
  const marker = page.indexOf(PREFETCH_MARKER);
  if (marker < 0) {
    return null;
  }
  const from = marker + PREFETCH_MARKER.length;
  const end = page.indexOf('");', from);
  if (end < 0) {
    return null;
  }
  try {
    const json = JSON.parse(`"${page.slice(from, end)}"`) as string;
    const parsed: unknown = JSON.parse(json);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function stringField(source: JsonObject | undefined, key: string): string | undefined {
  const value = source?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function sizeOf(entry: JsonObject): number | undefined {
  const value = entry.bytes;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function entryLink(entry: JsonObject, pageUrl: string): DecryptedLink | null {
  const href = stringField(entry, "href");
  if (!href) {
    return null;
  }
  const url = resolveRelativeUrl(pageUrl, href);
  if (!url) {
    return null;
  }
  return {
    url,
    filename: stringField(entry, "filename"),
    sizeBytes: sizeOf(entry),
  };
}

function packageName(response: JsonObject): string | undefined {
  const folder = isObject(response.folder) ? response.folder : undefined;
  const name = stringField(folder, "filename");
  if (name) {
    return name;
  }
  const sharedInfos = Array.isArray(response.shared_link_infos) ? response.shared_link_infos : [];
  const first = sharedInfos.find(isObject);
  return first ? stringField(first, "displayName") : undefined;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "dropbox-folder",
    name: "Dropbox Folder",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:dropbox\\.com|dl\\.dropboxusercontent\\.com)/(?:sh|scl/fo|sc)/.+$",
    ],
  },

  canHandle(url: string): boolean {
    return FOLDER_URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const pageUrl = url.replace(/[?&](?:dl|raw)=[^&]*/gi, "").split("#")[0];
    const resp = await ctx.http.fetch(pageUrl);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410 || resp.status === 460) {
      throw new Error("folder not found");
    }
    if (/\/sm\/password/i.test(resp.text)) {
      // shortcut: password protected folders need a password prompt; upgrade when the host API can ask for one.
      throw new Error("folder is password protected");
    }
    if (/shared_link_deleted|shared_link_generic_error|sharing\/error_shmodel/i.test(resp.text)) {
      throw new Error("folder not found");
    }
    if (
      resp.status === 403 ||
      /files_shared_content_link_login_page|invitation-claimed-access-request-container/.test(
        resp.text,
      )
    ) {
      throw new Error("folder needs a dropbox login");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`dropbox returned HTTP ${resp.status}`);
    }

    const response = prefetchJson(resp.text);
    const entries = Array.isArray(response?.entries) ? response.entries : [];
    if (entries.length === 0) {
      throw new Error("folder is empty");
    }
    // shortcut: only the first preloaded page of a folder is read; add the voucher pagination request for very large folders.
    const links = entries
      .filter(isObject)
      .map((entry) => entryLink(entry, pageUrl))
      .filter((link): link is DecryptedLink => link !== null);
    return {
      packageName: packageName(response ?? {}),
      links,
    };
  },
});
