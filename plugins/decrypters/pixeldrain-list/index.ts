import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const API_BASE = "https://pixeldrain.com/api";
const LIST_URL_RE =
  /^https?:\/\/(?:www\.)?(?:pixeldrain\.(?:com|net|nl|biz|tech|dev)|pixeldra\.in)\/l\/([A-Za-z0-9]+)(?:[/?#].*)?$/i;

interface ListFileEntry {
  readonly id?: string;
  readonly name?: string;
  readonly size?: number;
}

interface ListResponse {
  readonly success?: boolean;
  readonly value?: string;
  readonly message?: string;
  readonly title?: string;
  readonly files?: readonly ListFileEntry[];
}

function extractListId(url: string): string | null {
  const match = LIST_URL_RE.exec(url);
  return match ? match[1] : null;
}

function parseJson(text: string): ListResponse {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as ListResponse;
    }
  } catch {
    // Handled below as an invalid API response.
  }
  throw new Error("pixeldrain returned invalid JSON");
}

export default defineDecrypterPlugin({
  manifest: {
    id: "pixeldrain-list",
    name: "Pixeldrain List",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [
      "^https?://(?:www\\.)?(?:pixeldrain\\.(?:com|net|nl|biz|tech|dev)|pixeldra\\.in)/l/[A-Za-z0-9]+(?:[/?#].*)?$",
    ],
  },

  canHandle(url: string): boolean {
    return extractListId(url) !== null;
  },

  async decryptLinks(ctx, url) {
    const listId = extractListId(url);
    if (!listId) {
      throw new Error("invalid pixeldrain list url");
    }

    const resp = await ctx.http.fetch(`${API_BASE}/list/${listId}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404) {
      throw new Error("list not found");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`pixeldrain list returned HTTP ${resp.status}`);
    }

    const data = parseJson(resp.text);
    if (data.success === false) {
      if (data.value === "not_found") {
        throw new Error("list not found");
      }
      throw new Error(data.message || data.value || "pixeldrain API error");
    }

    const files = Array.isArray(data.files) ? data.files : [];
    const links = files
      .filter(
        (file): file is ListFileEntry & { readonly id: string } =>
          typeof file?.id === "string" && file.id.length > 0,
      )
      .map((file) => ({
        url: `https://pixeldrain.com/u/${file.id}`,
        filename: typeof file.name === "string" && file.name.length > 0 ? file.name : undefined,
        sizeBytes:
          typeof file.size === "number" && Number.isFinite(file.size) ? file.size : undefined,
      }));

    const title = typeof data.title === "string" ? data.title.trim() : "";
    return {
      packageName: title.length > 0 ? title : listId,
      links,
    };
  },
});
