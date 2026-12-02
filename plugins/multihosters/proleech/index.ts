import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HttpResponse } from "../../sdk/index.ts";

const API = "https://proleech.link/dl/debrid/deb_api.php";

const CODES: ErrorCodes<number> = {
  invalid: [-10, -9, -8, -6, -5, -1],
  hostDown: [4, 7, 8, 9],
  quota: [],
};

interface Reply {
  error?: number;
  message?: string;
  premium?: unknown;
  subscriptions_date?: string;
  link?: string;
}

function check(resp: HttpResponse): Reply {
  const body = parseJson<Reply>(resp.text);
  if (body === undefined) {
    throw new Error(`proleech: unexpected response (HTTP ${resp.status})`);
  }
  const code = body.error;
  if (code === undefined || code === 0) {
    return body;
  }
  throw apiError(CODES, code, `proleech: ${body.message ?? `error ${code}`}`);
}

function apiUrl(params: Readonly<Record<string, string>>): string {
  return `${API}?${form(params)}`;
}

function expiresAt(raw: string | undefined): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw ?? "")) {
    return undefined;
  }
  return Date.parse(`${raw}T23:59:59Z`) - 60_000;
}

export default defineMultihostPlugin({
  manifest: {
    id: "proleech",
    name: "Proleech",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      const info = check(
        await apiFetch(
          ctx,
          apiUrl({
            apiusername: account.username,
            apikey: account.password,
            account: "",
          }),
        ),
      );
      const list = parseJson<string[]>((await apiFetch(ctx, `${API}?hosts`)).text) ?? [];
      return {
        valid: true,
        premium: ["true", "yes"].includes(String(info.premium).toLowerCase()),
        expiresAt: expiresAt(info.subscriptions_date),
        hosts: [
          ...new Set(
            list.flatMap((entry) =>
              entry
                .split("/")
                .map((domain) => domain.trim().toLowerCase())
                .filter((domain) => domain.includes(".")),
            ),
          ),
        ],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const info = check(
      await apiFetch(
        ctx,
        apiUrl({ apiusername: account.username, apikey: account.password, link: url }),
      ),
    );
    if (!info.link) {
      throw new Error("proleech: no download link in response");
    }
    return { url: info.link };
  },
});
