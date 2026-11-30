import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  type DecryptedLink,
  defineDecrypterPlugin,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?huaban\\.com/boards/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const MAX_PAGES = 50;
const PAGE_LIMIT = 40;

interface HuabanPin {
  readonly pin_id?: number | string;
}

interface NextBoardData {
  readonly props?: {
    readonly pageProps?: {
      readonly serversideBoard?: {
        readonly title?: string;
        readonly pin_count?: number;
      };
      readonly serverSidePins?: readonly HuabanPin[];
    };
  };
}

interface BoardApiResponse {
  readonly pins?: readonly HuabanPin[];
}

export default defineDecrypterPlugin({
  manifest: {
    id: "huaban-board",
    name: "Huaban Board",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const match = URL_RE.exec(url);
    if (!match) {
      throw new Error("invalid huaban board url");
    }
    const boardId = match[1];

    const resp = await ctx.http.fetch(`https://huaban.com/boards/${boardId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      throw new Error("huaban board not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`huaban board returned HTTP ${resp.status}`);
    }

    const script = ctx.html.select(resp.text, 'script[type="application/json"]')[0];
    if (!script?.text.trim()) {
      throw new Error("huaban board data not found");
    }
    const data = parseJsonObject<NextBoardData>(script.text.trim(), "huaban board");
    const board = data.props?.pageProps?.serversideBoard;
    if (!board) {
      throw new Error("huaban board not found");
    }
    const totalPins = typeof board.pin_count === "number" ? board.pin_count : 0;
    const titleEl = ctx.html.select(resp.text, "title")[0]?.text.trim();
    const packageName = board.title?.trim() || (titleEl ? decodeHtmlEntities(titleEl) : boardId);

    const links: DecryptedLink[] = [];
    const seen = new Set<string>();
    let pins: readonly HuabanPin[] = data.props?.pageProps?.serverSidePins ?? [];
    let lastPinId: string | null = null;

    for (let page = 0; page < MAX_PAGES; page++) {
      let added = 0;
      for (const pin of pins) {
        const pinId = pin?.pin_id !== undefined ? String(pin.pin_id) : "";
        if (!pinId || pinId === "0" || seen.has(pinId)) {
          continue;
        }
        seen.add(pinId);
        links.push({ url: `https://huaban.com/pins/${pinId}`, filename: `${pinId}.jpg` });
        lastPinId = pinId;
        added++;
      }

      if (added < PAGE_LIMIT || (totalPins > 0 && links.length >= totalPins) || !lastPinId) {
        break;
      }

      const nextResp = await ctx.http.fetch(
        `https://huaban.com/v3/boards/${boardId}/pins?limit=${PAGE_LIMIT}&max=${encodeURIComponent(lastPinId)}&fields=pins:PIN%7Cboard:BOARD_DETAIL%7Ccheck`,
        {
          headers: {
            Accept: "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "X-Request": "JSON",
          },
        },
      );
      if (isChallenge(nextResp)) {
        throw blockedError();
      }
      if (nextResp.status < 200 || nextResp.status >= 300) {
        break;
      }
      const nextData = parseJsonObject<BoardApiResponse>(nextResp.text, "huaban board page");
      pins = Array.isArray(nextData.pins) ? nextData.pins : [];
      if (pins.length === 0) {
        break;
      }
    }

    if (links.length === 0) {
      throw new Error("huaban board is empty");
    }
    return { packageName, links };
  },
});
