import { decodeHtmlEntities } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const PAGE_RE =
  /^https?:\/\/(?:www\.)?my\.mail\.ru\/[^/]+\/[^/]+\/photo(?:\?album_id=[a-z0-9\-_]+)?$/i;
const ALBUM_RE = /^https?:\/\/(?:www\.)?my\.mail\.ru\/([^/]+)\/([^/]+)\/photo\?album_id=(.+)$/i;
const MAX_SEGMENTS = 50;

const REQUEST_HEADERS: Readonly<Record<string, string>> = {
  "X-Requested-With": "XMLHttpRequest",
  Cookie: "ero_accept=1",
};

const OFFLINE_MARKERS = [
  'class="photo-catalog_nofound"',
  'class="b-catalog__photo-notfound"',
  'class="oranzhe"><b>Ошибка</b>',
];

function parseNumber(html: string, key: string): number {
  const raw = new RegExp(`"${key}"\\s*:\\s*"?([0-9]+)`).exec(html)?.[1];
  return raw ? Number.parseInt(raw, 10) : 0;
}

interface PhotoItem {
  readonly url: string;
  readonly filename: string;
}

function parseItems(html: string): PhotoItem[] {
  const items: PhotoItem[] = [];
  for (const match of html.matchAll(
    /<div class="l-catalog_item" data-bubble-config=[\s\S]*?<\/div>/g,
  )) {
    const box = match[0];
    const image = /style="background-image:url\((http[^)]+p-\d+\.jpg)\)/.exec(box)?.[1];
    const mainLink = /"(https?:\/\/my\.mail\.ru\/[^<>"]+\/photo\/\d+\/\d+\.html)"/.exec(box)?.[1];
    const photoId = mainLink ? /(\d+)\.html$/.exec(mainLink)?.[1] : undefined;
    if (!image || !mainLink || !photoId) {
      continue;
    }
    const ext = /\.([A-Za-z0-9]{2,4})$/.exec(image.split(/[?#]/)[0])?.[1] ?? "jpg";
    items.push({ url: mainLink, filename: `${photoId}.${ext}` });
  }
  return items;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "my-mail-ru-photos",
    name: "my.mail.ru Photos",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?my\\.mail\\.ru/[^/]+/[^/]+/photo(?:\\?album_id=[a-z0-9\\-_]+)?$",
    ],
  },

  canHandle(url: string): boolean {
    return PAGE_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const resp = await ctx.http.fetch(url, { headers: REQUEST_HEADERS });
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (
      resp.status === 404 ||
      resp.finalUrl.includes("/login") ||
      OFFLINE_MARKERS.some((marker) => resp.text.includes(marker))
    ) {
      throw new Error("album not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`my.mail.ru returned HTTP ${resp.status}`);
    }
    if (resp.text.includes('class="l-button l-button_password"')) {
      throw new Error("password protected albums are not supported");
    }
    const html = resp.text;
    const album = ALBUM_RE.exec(url);
    if (!album) {
      // Profile page: every album id it lists continues as an album link.
      const profile = /^https?:\/\/(?:www\.)?my\.mail\.ru\/([^/]+)\/([^/]+)\/photo/i.exec(url);
      const albumsAll = /"albumsAll"\s*:\s*\[([\s\S]*?)\]/.exec(html)?.[1];
      const ids = albumsAll
        ? [...albumsAll.matchAll(/"([^<>"]*?)"/g)].map((match) => match[1])
        : [];
      if (!profile || ids.length === 0) {
        throw new Error("profile not found");
      }
      return {
        packageName: profile[2],
        links: ids.map(
          (id) => `https://my.mail.ru/${profile[1]}/${profile[2]}/photo?album_id=${id}`,
        ),
      };
    }

    const [, folder, user, albumId] = album;
    const albumName = decodeHtmlEntities(
      /<h1 class="l-header1">([^<>"]*?)<\/h1>/.exec(html)?.[1] ?? "",
    ).trim();
    const perSegment = parseNumber(html, "imagesOffset") || 0;
    const total = parseNumber(html, "imagesTotal");
    const links: PhotoItem[] = [];
    const seen = new Set<string>();

    const collect = (source: string): number => {
      let added = 0;
      for (const item of parseItems(source)) {
        if (seen.has(item.url)) {
          continue;
        }
        seen.add(item.url);
        links.push(item);
        added++;
      }
      return added;
    };

    collect(html);
    for (
      let segment = 1;
      segment < MAX_SEGMENTS && (total <= 0 || links.length < total);
      segment++
    ) {
      if (perSegment <= 0) {
        break;
      }
      const ajaxUrl = `https://my.mail.ru/${folder}/${user}/ajax?ajax_call=1&func_name=photo.photostream&mna=false&mnb=false&encoding=windows-1251&arg_offset=${
        segment * perSegment
      }&arg_marker=1&arg_album_id=${albumId}`;
      const ajax = await ctx.http.fetch(ajaxUrl, { headers: REQUEST_HEADERS });
      if (ajax.status < 200 || ajax.status >= 300) {
        break;
      }
      if (collect(ajax.text.replace(/\\/g, "")) === 0) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("album is empty");
    }
    return { packageName: albumName || albumId, links };
  },
});
