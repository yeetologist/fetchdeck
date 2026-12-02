import { IWARA_API, IWARA_HOSTS, type IwaraItem, iwaraGet, iwaraHeaders } from "../../lib/iwara.ts";
import { defineDecrypterPlugin, type HostContext } from "../../sdk/index.ts";

const URL_RE = new RegExp(
  `^https?://(?:[A-Za-z0-9]+\\.)?(${IWARA_HOSTS})/(?:(?:users|profile)/([^/?]+)(?:/videos)?|playlist/([a-f0-9-]+))`,
  "i",
);
const MAX_PAGES = 200;

interface Page {
  readonly count?: number;
  readonly limit?: number;
  readonly playlist?: { readonly title?: string };
  readonly results?: readonly IwaraItem[];
}

async function paginate(
  ctx: HostContext,
  base: string,
  query: string,
  host: string,
  h: Record<string, string>,
) {
  const seen = new Set<string>(["thumbnails"]);
  const links: { url: string }[] = [];
  let title: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await iwaraGet<Page>(ctx, `${base}?${query}page=${page}`, h);
    if (!data) throw new Error("iwara list not found");
    title ??= data.playlist?.title;
    let fresh = 0;
    for (const r of data.results ?? []) {
      if (!r.id || seen.has(r.id)) continue;
      seen.add(r.id);
      fresh++;
      // Externally hosted entries point straight at their host.
      links.push({ url: r.embedUrl || `https://www.${host}/video/${r.id}` });
    }
    if (fresh === 0 || (data.count ?? 0) < (data.limit ?? 0)) break;
  }
  if (links.length === 0) throw new Error("iwara list is empty");
  return { title, links };
}

export default defineDecrypterPlugin({
  manifest: {
    id: "iwara-list",
    name: "Iwara profiles & playlists",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_RE.source],
  },
  canHandle: (url) => URL_RE.test(url),
  async decryptLinks(ctx, url) {
    const [, site = "iwara.tv", user, playlist] = URL_RE.exec(url) ?? [];
    const host = site.toLowerCase();
    const h = iwaraHeaders(url);
    if (playlist) {
      const r = await paginate(ctx, `${IWARA_API}/playlist/${playlist}`, "", host, h);
      return { packageName: r.title, links: r.links };
    }
    const profile = await iwaraGet<{ user?: { id?: string; name?: string } }>(
      ctx,
      `${IWARA_API}/profile/${user}`,
      h,
    );
    const userId = profile?.user?.id;
    if (!userId) throw new Error("iwara profile not found");
    const r = await paginate(ctx, `${IWARA_API}/videos`, `sort=date&user=${userId}&`, host, h);
    return { packageName: profile.user?.name, links: r.links };
  },
});
