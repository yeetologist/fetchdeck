import {
  blockedError,
  defineDecrypterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const API_BASE = "https://api.ardaudiothek.de/graphql";
const CONTENT_RE = /\/(?:sendung|episode)\/(?:[\w-]+\/)*(\d+|urn:ard:[a-z]+:[a-fA-F0-9]+)\/?/;
const ITEMS_PER_PAGE = 24;

const QUERY_EPISODE =
  "query($id:ID!){item(id:$id){id title duration episodeNumber startDate image{url1X1} show{id title} programSet{id publicationService{organizationName}} audioList{href distributionType audioBitrate}}}";
const QUERY_SHOW =
  "query($id:ID!,$count:Int!,$after:Cursor){show(id:$id){id title publicationService{organizationName} items(first:$count after:$after filter:{isPublished:{equalTo:true}}){pageInfo{hasNextPage endCursor} nodes{id url title duration episodeNumber startDate image{url1X1} audioList{href distributionType audioBitrate}}}}}";

interface AudioSource {
  readonly href?: string;
  readonly distributionType?: string;
  readonly audioBitrate?: number;
}

interface EpisodeNode {
  readonly id?: string;
  readonly url?: string;
  readonly title?: string;
  readonly duration?: number;
  readonly audioList?: readonly AudioSource[];
  readonly image?: { readonly url1X1?: string };
}

interface ShowNode {
  readonly id?: string;
  readonly title?: string;
  readonly publicationService?: { readonly organizationName?: string };
  readonly items?: {
    readonly pageInfo?: { readonly hasNextPage?: boolean; readonly endCursor?: string };
    readonly nodes?: readonly EpisodeNode[];
  };
}

type Data = { readonly item?: EpisodeNode; readonly show?: ShowNode };

function extractContentId(url: string): string | null {
  return CONTENT_RE.exec(url)?.[1] ?? null;
}

async function query(
  ctx: HostContext,
  document: string,
  variables: Record<string, unknown>,
): Promise<Data> {
  const resp = await ctx.http.fetch(API_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: document, variables }),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    throw new Error("ard audiothek item not found");
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ard audiothek returned HTTP ${resp.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(resp.text);
  } catch {
    throw new Error("ard audiothek returned invalid JSON");
  }
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("ard audiothek returned invalid JSON");
  }
  return ((parsed as { readonly data?: Data }).data ?? {}) as Data;
}

/** Download source first, then highest bitrate. */
function pickBestAudio(sources: readonly AudioSource[] | undefined): AudioSource | null {
  let best: AudioSource | null = null;
  let bestScore = -1;
  for (const source of sources ?? []) {
    if (!source.href) {
      continue;
    }
    let score = typeof source.audioBitrate === "number" ? source.audioBitrate : 0;
    if (source.distributionType === "download") {
      score += 1_000_000;
    }
    if (score > bestScore) {
      best = source;
      bestScore = score;
    }
  }
  return best;
}

function audioUrl(href: string): string {
  return href.startsWith("//") ? `https:${href}` : href;
}

function extensionOf(href: string): string {
  const path = href.split(/[?#]/)[0];
  return /\.([A-Za-z0-9]{2,4})$/.exec(path)?.[1]?.toLowerCase() ?? "mp3";
}

function episodeFilename(episode: EpisodeNode, source: AudioSource, prefix: string): string {
  const href = audioUrl(source.href ?? "");
  const title = (episode.title ?? episode.id ?? "episode").trim();
  return `${prefix}${title}.${extensionOf(href)}`;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "ardaudiothek",
    name: "ARD Audiothek",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:ardaudiothek\\.de|ardsounds\\.de)/(?:sendung|episode)/(?:[\\w-]+/)*(?:\\d+|urn:ard:[a-z]+:[a-fA-F0-9]+)/?",
    ],
  },

  canHandle(url: string): boolean {
    return extractContentId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const id = extractContentId(url);
    if (!id) {
      throw new Error("invalid ard audiothek url");
    }
    const isShow = id.startsWith("urn:")
      ? id.startsWith("urn:ard:show:")
      : url.includes("/sendung/");

    if (!isShow) {
      const data = await query(ctx, QUERY_EPISODE, { id });
      const item = data.item;
      if (!item) {
        throw new Error("ard audiothek episode not found");
      }
      const best = pickBestAudio(item.audioList);
      if (!best) {
        throw new Error("ard audiothek episode has no audio");
      }
      return {
        packageName: item.title,
        links: [
          {
            url: audioUrl(best.href ?? ""),
            filename: episodeFilename(item, best, ""),
          },
        ],
      };
    }

    const nodes: EpisodeNode[] = [];
    let show: ShowNode | undefined;
    let after: string | undefined;
    for (let page = 1; page <= 200; page++) {
      const variables: Record<string, unknown> = { id, count: ITEMS_PER_PAGE };
      if (after) {
        variables.after = after;
      }
      const data = await query(ctx, QUERY_SHOW, variables);
      if (!data.show) {
        if (page === 1) {
          throw new Error("ard audiothek show not found");
        }
        break;
      }
      show = show ?? data.show;
      nodes.push(...(data.show.items?.nodes ?? []));
      const pageInfo = data.show.items?.pageInfo;
      if (!pageInfo?.hasNextPage || !pageInfo.endCursor) {
        break;
      }
      after = pageInfo.endCursor;
    }
    if (nodes.length === 0) {
      throw new Error("ard audiothek show not found");
    }

    const padLength = String(nodes.length).length;
    const single = nodes.length === 1;
    const links: { url: string; filename: string }[] = [];
    nodes.forEach((node, index) => {
      const best = pickBestAudio(node.audioList);
      if (!best) {
        return;
      }
      const prefix = single ? "" : `${String(index + 1).padStart(padLength, "0")} - `;
      links.push({
        url: audioUrl(best.href ?? ""),
        filename: episodeFilename(node, best, prefix),
      });
    });
    if (links.length === 0) {
      throw new Error("ard audiothek show has no audio");
    }
    return { packageName: show?.title, links };
  },
});
