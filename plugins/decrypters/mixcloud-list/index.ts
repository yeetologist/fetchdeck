import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { base64ToBytes, decodeUtf8 } from "../../lib/mega.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const GRAPHQL_URL = "https://app.mixcloud.com/graphql";
const RESERVED = new Set([
  "about",
  "categories",
  "competitions",
  "developers",
  "discover",
  "media",
  "select",
  "tag",
  "terms",
  "upload",
]);

/** Stream URLs are XOR-encrypted with a fixed key and base64 encoded. */
const STREAM_KEY = "IFYOUWANTTHEARTISTSTOGETPAIDDONOTDOWNLOADFROMMIXCLOUD";
const DEFAULT_EXT = ".mp3";

interface StreamInfo {
  readonly url?: string;
  readonly hlsUrl?: string;
  readonly dashUrl?: string;
}

interface Owner {
  readonly displayName?: string;
  readonly username?: string;
}

interface Cloudcast {
  readonly id?: string;
  readonly name?: string;
  readonly slug?: string;
  readonly audioLength?: number;
  readonly owner?: Owner;
  readonly streamInfo?: StreamInfo;
  readonly previewUrl?: string;
}

interface UploadEdge {
  readonly node?: Cloudcast;
}

interface CloudcastResponse {
  readonly data?: {
    readonly cloudcastLookup?: Cloudcast | null;
    readonly user?: {
      readonly uploads?: {
        readonly edges?: readonly UploadEdge[];
        readonly pageInfo?: { readonly hasNextPage?: boolean };
      };
    } | null;
  };
}

function decodeStream(encoded: string): string {
  if (encoded.length === 0) {
    return "";
  }
  const bytes = base64ToBytes(encoded);
  const plain = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    plain[i] = bytes[i] ^ (STREAM_KEY.charCodeAt(i % STREAM_KEY.length) & 0xff);
  }
  return decodeUtf8(plain);
}

function parseFeedParam(url: string): string | null {
  const match = /[?&]feed=([^&]+)/i.exec(url);
  if (!match) {
    return null;
  }
  let feed = match[1];
  try {
    feed = decodeURIComponent(feed);
  } catch {
    // Keep the raw value.
  }
  if (feed.startsWith("/")) {
    return `https://www.mixcloud.com${feed}`;
  }
  return feed;
}

function singleAudioLookup(url: string): { username: string; slug: string } | null {
  const match = /^https?:\/\/(?:www\.)?mixcloud\.com\/([^/?#]+)\/([^/?#]+)\/?$/i.exec(url);
  if (!match) {
    return null;
  }
  try {
    return { username: decodeURIComponent(match[1]), slug: decodeURIComponent(match[2]) };
  } catch {
    return { username: match[1], slug: match[2] };
  }
}

function channelName(url: string): string | null {
  const match = /^https?:\/\/(?:www\.)?mixcloud\.com\/([^/?#]+)\/?$/i.exec(url);
  if (!match) {
    return null;
  }
  const name = match[1];
  return RESERVED.has(name.toLowerCase()) ? null : name;
}

async function graphql(
  ctx: HostContext,
  query: string,
  variables: object,
): Promise<CloudcastResponse> {
  const resp = await ctx.http.fetch(GRAPHQL_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`mixcloud graphql returned HTTP ${resp.status}`);
  }
  return parseJsonObject<CloudcastResponse>(resp.text, "mixcloud graphql");
}

/** Filename, size and URL of one cloudcast, or `null` when it has no usable stream. */
function linkFor(node: Cloudcast | undefined, prefix = ""): DecryptedLink | null {
  if (!node) {
    return null;
  }
  const title = node.name?.trim();
  const uploader = node.owner?.displayName?.trim();
  if (!title || !uploader) {
    return null;
  }
  let url = node.streamInfo?.url ? decodeStream(node.streamInfo.url) : "";
  if (url.length > 0) {
    if (url.includes("test")) {
      return null;
    }
  } else if (node.previewUrl) {
    url = node.previewUrl;
    prefix = "[preview] ";
  } else {
    return null;
  }
  const lower = url.toLowerCase();
  let ext = DEFAULT_EXT;
  if (lower.includes(".m4a")) {
    ext = ".m4a";
  } else if (lower.includes(".mp3")) {
    ext = ".mp3";
  } else if (!node.previewUrl) {
    return null;
  }
  const seconds = typeof node.audioLength === "number" ? node.audioLength : 0;
  return {
    url,
    filename: `${prefix}${decodeHtmlEntities(uploader)} - ${decodeHtmlEntities(title)}${ext}`,
    // Rough MP3 estimate: a 64 kiB/s stream.
    sizeBytes: seconds > 0 ? Math.round((seconds * 64 * 1024) / 8) : undefined,
  };
}

async function crawlSingle(ctx: HostContext, lookup: { username: string; slug: string }) {
  const data = await graphql(
    ctx,
    "query Cloudcast($lookup: CloudcastLookup!) { cloudcastLookup(lookup: $lookup) { id name slug audioLength owner { displayName username } streamInfo { url hlsUrl dashUrl } previewUrl } }",
    { lookup },
  );
  const node = data.data?.cloudcastLookup;
  if (!node) {
    throw new Error("mixcloud track not found");
  }
  const link = linkFor(node);
  if (!link) {
    throw new Error("mixcloud track has no downloadable stream");
  }
  return {
    packageName: decodeHtmlEntities(node.name?.trim() || lookup.slug),
    links: [link],
  };
}

async function crawlChannel(ctx: HostContext, username: string) {
  const data = await graphql(
    ctx,
    "query UserUploads($lookup: UserLookup!) { user: userLookup(lookup: $lookup) { id username displayName uploads { edges { node { id name slug audioLength owner { displayName username } streamInfo { url } previewUrl } } pageInfo { hasNextPage } } } }",
    { lookup: { username } },
  );
  const user = data.data?.user;
  if (!user) {
    throw new Error("mixcloud user not found");
  }
  const seen = new Set<string>();
  const links: DecryptedLink[] = [];
  for (const edge of user.uploads?.edges ?? []) {
    const node = edge.node;
    if (!node?.id || seen.has(node.id)) {
      continue;
    }
    const link = linkFor(node);
    if (link) {
      seen.add(node.id);
      links.push(link);
    }
  }
  if (links.length === 0) {
    throw new Error("mixcloud user has no downloadable uploads on the first page");
  }
  // shortcut: only the first (newest) uploads page is crawled, pagination needs a cursor loop.
  return { packageName: username, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "mixcloud-list",
    name: "Mixcloud",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?mixcloud\\.com/widget/iframe/\\?.+",
      "^https?://(?:www\\.)?mixcloud\\.com/[^/?#]+/[^/?#]+/?$",
      "^https?://(?:www\\.)?mixcloud\\.com/[^/?#]+/?$",
    ],
  },

  canHandle(url: string): boolean {
    if (/^https?:\/\/(?:www\.)?mixcloud\.com\/widget\/iframe\/\?/i.test(url)) {
      return true;
    }
    return singleAudioLookup(url) !== null || channelName(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const feed = /\/widget\/iframe\/\?/i.test(url) ? parseFeedParam(url) : null;
    const target = feed ?? url;
    if (/^https?:\/\//i.test(target) === false) {
      throw new Error("invalid mixcloud feed url");
    }
    const lookup = singleAudioLookup(target);
    if (lookup) {
      return crawlSingle(ctx, lookup);
    }
    const channel = channelName(target);
    if (channel) {
      return crawlChannel(ctx, channel);
    }
    throw new Error("unsupported mixcloud url");
  },
});
