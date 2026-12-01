import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { urlExt } from "../../lib/tube.ts";
import { type DecryptedLink, defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const ARTWORK_RE = /^https?:\/\/(?:www\.)?artstation\.com\/artwork\/([A-Za-z0-9]+)/i;
const ARTIST_RE =
  /^https?:\/\/(?:www\.)?artstation\.com\/(?:artist\/)?([A-Za-z0-9_-]+)(?:\/likes)?\/?$/i;
const RESERVED = new Set([
  "about",
  "artwork",
  "blogs",
  "contests",
  "jobs",
  "marketplace",
  "search",
  "users",
]);
const JSON_HEADERS = {
  Accept: "application/json, text/javascript, */*; q=0.01",
  "X-Requested-With": "XMLHttpRequest",
};
const PROJECT_PAGE = 50;
const MAX_PAGES = 10;
/** Each project needs one extra request; keep a single crawl bounded. */
const MAX_PROJECTS = 12;

interface Asset {
  readonly id?: number;
  readonly image_url?: string;
  readonly width?: number;
  readonly asset_type?: string;
  readonly title?: string;
  readonly has_image?: boolean;
  readonly player_embedded?: string;
}

interface Project {
  readonly title?: string;
  readonly assets?: readonly Asset[];
  readonly user?: { readonly full_name?: string; readonly username?: string };
}

interface ProjectSummary {
  readonly hash_id?: string;
  readonly title?: string;
  readonly description?: string;
  readonly user?: { readonly full_name?: string };
}

interface ProjectPage {
  readonly total_count?: number;
  readonly data?: readonly ProjectSummary[];
}

function assetLinks(project: Project, projectId: string): DecryptedLink[] {
  const fullName = project.user?.full_name?.trim() ?? "";
  const projectTitle = decodeHtmlEntities(project.title ?? "").trim();
  const links: DecryptedLink[] = [];
  for (const asset of project.assets ?? []) {
    let url = asset.image_url;
    const width = typeof asset.width === "number" ? asset.width : 0;
    if (
      !url ||
      asset.has_image === false ||
      asset.asset_type === "video_clip" ||
      (asset.player_embedded ?? "").length > 0
    ) {
      continue;
    }
    if (width > 1920 && url.includes("/large/") && !url.includes("/assets/images/")) {
      url = url.replace("/large/", "/4k/");
    }
    const id = asset.id !== undefined ? String(asset.id) : projectId;
    const stem = asset.title?.trim() || projectTitle || id;
    const ext = urlExt(url, ".jpg");
    const filename = `${fullName ? `${fullName}_` : ""}${stem}_${id}${ext}`;
    links.push({ url, filename: decodeHtmlEntities(filename) });
  }
  return links;
}

async function fetchProject(ctx: HostContext, id: string): Promise<Project | null> {
  const resp = await ctx.http.fetch(`https://www.artstation.com/projects/${id}.json`, {
    headers: JSON_HEADERS,
  });
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`artstation project returned HTTP ${resp.status}`);
  }
  return parseJsonObject<Project>(resp.text, "artstation");
}

async function crawlArtwork(ctx: HostContext, id: string) {
  const project = await fetchProject(ctx, id);
  if (!project) {
    throw new Error("artstation project not found");
  }
  const links = assetLinks(project, id);
  if (links.length === 0) {
    throw new Error("artstation project has no downloadable images");
  }
  const fullName = project.user?.full_name?.trim() ?? "";
  const title = decodeHtmlEntities(project.title ?? "").trim();
  const packageName =
    links.length > 1 && fullName && title ? `${fullName}-${title}` : fullName || id;
  return { packageName, links };
}

async function crawlArtist(ctx: HostContext, username: string) {
  const profile = await ctx.http.fetch(`https://www.artstation.com/users/${username}.json`, {
    headers: JSON_HEADERS,
  });
  if (profile.status === 404 || profile.status === 410) {
    throw new Error("artstation user not found");
  }
  if (profile.status < 200 || profile.status >= 300) {
    throw new Error(`artstation user returned HTTP ${profile.status}`);
  }
  const owner = parseJsonObject<{ full_name?: string; title?: string }>(profile.text, "artstation");
  const links: DecryptedLink[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const resp = await ctx.http.fetch(
      `https://www.artstation.com/users/${username}/projects.json?randomize=false&page=${page}`,
      { headers: JSON_HEADERS },
    );
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("artstation user not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`artstation projects returned HTTP ${resp.status}`);
    }
    const listing = parseJsonObject<ProjectPage>(resp.text, "artstation");
    const projects = listing.data ?? [];
    if (page === 1) {
      if (projects.length === 0) {
        throw new Error("artstation user has no projects");
      }
    }
    for (const summary of projects) {
      if (links.length >= MAX_PROJECTS) {
        break;
      }
      if (!summary.hash_id) {
        continue;
      }
      const project = await fetchProject(ctx, summary.hash_id);
      if (project) {
        links.push(...assetLinks(project, summary.hash_id));
      }
    }
    if (projects.length < PROJECT_PAGE || links.length >= MAX_PROJECTS) {
      break;
    }
  }
  // shortcut: artist crawls stop after 12 projects per call.
  if (links.length === 0) {
    throw new Error("artstation projects have no downloadable images");
  }
  const title = decodeHtmlEntities(owner.title ?? "").trim();
  return {
    packageName: [owner.full_name?.trim() || username, links.length > 1 ? title : ""]
      .filter((part) => part.length > 0)
      .join(" "),
    links,
  };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "artstation-crawler",
    name: "ArtStation",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?artstation\\.com/artwork/[A-Za-z0-9]+",
      "^https?://(?:www\\.)?artstation\\.com/(?:artist/)?[A-Za-z0-9_-]+(?:/likes)?/?$",
    ],
  },

  canHandle(url: string): boolean {
    if (ARTWORK_RE.test(url)) {
      return true;
    }
    const name = ARTIST_RE.exec(url)?.[1]?.toLowerCase();
    return name !== undefined && !RESERVED.has(name);
  },

  async decryptLinks(ctx, url) {
    const artwork = ARTWORK_RE.exec(url);
    if (artwork) {
      return crawlArtwork(ctx, artwork[1]);
    }
    const artist = ARTIST_RE.exec(url);
    if (artist) {
      return crawlArtist(ctx, artist[1]);
    }
    throw new Error("unsupported artstation url");
  },
});
