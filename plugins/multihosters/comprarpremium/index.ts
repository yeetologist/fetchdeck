import { utf8Bytes } from "../../lib/common.ts";
import { form, loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  defineMultihostPlugin,
  type HostContext,
  type HttpResponse,
} from "../../sdk/index.ts";

const BASE = "https://comprarpremium.com";
const DOWNLOAD_API = "https://baixarpremium.net/api/index.php";

const HOST_NORMALIZATION: Readonly<Record<string, string>> = {
  icerbox: "icerbox.com",
  fileal: "file.al",
  "1ficher": "1fichier.com",
  kee2share: "keep2share.cc",
};

function extractUtmhbCookie(resp: HttpResponse): string | null {
  const raw = Object.entries(resp.headers).find(([k]) => k.toLowerCase() === "set-cookie")?.[1];
  if (!raw) {
    return null;
  }
  const match = /(?:^|,\s*|;\s*)utmhb=([^;,\s]+)/i.exec(raw);
  return match?.[1] ? match[1].trim() : null;
}

function hexEncode(input: string): string {
  return Array.from(utf8Bytes(input), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeHosts(rawEntries: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of rawEntries) {
    const clean = raw.trim().toLowerCase();
    if (!clean || clean.includes(" ")) {
      continue;
    }
    const mapped = HOST_NORMALIZATION[clean] ?? clean;
    if (mapped.includes(".")) {
      out.add(mapped);
    }
  }
  return [...out];
}

async function freshLogin(
  ctx: HostContext,
  account: { username: string; password: string },
): Promise<string> {
  const resp = await ctx.http.fetch(`${BASE}/acoes/deslogado/logar.php`, {
    method: "POST",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      Referer: `${BASE}/logar/`,
    },
    body: form({ login: account.username, senha: account.password }),
  });

  if (resp.text.trim() === "6" || /Login\/E-mail ou senha inv[aá]lida/i.test(resp.text)) {
    throw accountError("invalid", "comprarpremium: invalid username or password");
  }

  const token = extractUtmhbCookie(resp);
  if (!token) {
    throw accountError("invalid", "comprarpremium: login cookie not issued");
  }
  return token;
}

async function readAccount(ctx: HostContext, token: string) {
  const cookieHeader = `utmhb=${token}`;
  const genResp = await ctx.http.fetch(`${BASE}/gerador/`, {
    headers: { Cookie: cookieHeader },
  });
  const hasGenerator = /id=["']BaixarLinkstxt["']/i.test(genResp.text);

  const activeResp = await ctx.http.fetch(`${BASE}/contas-ativas/`, {
    headers: { Cookie: cookieHeader },
  });
  if (
    activeResp.text.includes("acoes/deslogado/logar.php") ||
    (/\/logar\/?/i.test(activeResp.finalUrl) && !/contas-ativas/i.test(activeResp.finalUrl))
  ) {
    throw accountError("invalid", "comprarpremium: stored session was rejected");
  }

  const noPackage = />\s*Você não possui nenhum pacote de Conta Premium\.\s*</i.test(
    activeResp.text,
  );
  const hostsListText = /premium aos servidores\s*<span[^>]*>([^<]+)</i.exec(activeResp.text)?.[1];

  let rawHosts: string[];
  if (hostsListText) {
    rawHosts = hostsListText.split(",");
  } else {
    const homeResp = await ctx.http.fetch(`${BASE}/`, {
      headers: { Cookie: cookieHeader },
    });
    rawHosts = [...homeResp.text.matchAll(/data-nome-server=["']([^"']+)["']/gi)].map((m) => m[1]);
  }

  return {
    premium: hasGenerator && !noPackage,
    hosts: normalizeHosts(rawHosts),
  };
}

async function requestUnlock(
  ctx: HostContext,
  url: string,
  token: string,
): Promise<{ status: number; body: string }> {
  const query = `?link=${hexEncode(url)}&keypass=${encodeURIComponent(token)}&cp=1`;
  const resp = await ctx.http.fetch(`${DOWNLOAD_API}${query}`, {
    headers: { Cookie: `utmhb=${token}` },
  });
  return { status: resp.status, body: resp.text.trim() };
}

export default defineMultihostPlugin({
  manifest: {
    id: "comprarpremium",
    name: "ComprarPremium",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  login(ctx, account) {
    return loginOrInvalid(async () => {
      let token = account.session;
      let info: Awaited<ReturnType<typeof readAccount>> | undefined;
      if (token !== undefined) {
        try {
          info = await readAccount(ctx, token);
        } catch (e) {
          if (!(e instanceof Error) || !e.message.startsWith("[fetchdeck-account:invalid]")) {
            throw e;
          }
        }
      }
      if (info === undefined) {
        token = await freshLogin(ctx, account);
        info = await readAccount(ctx, token);
      }
      return {
        valid: true,
        premium: info.premium,
        session: token,
        hosts: info.hosts,
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    let token = account.session ?? (await freshLogin(ctx, account));
    let res = await requestUnlock(ctx, url, token);

    if (res.body === "autenticacao" && account.session !== undefined) {
      token = await freshLogin(ctx, account);
      res = await requestUnlock(ctx, url, token);
    }

    if (res.body === "autenticacao") {
      throw accountError("invalid", "comprarpremium: session rejected");
    }
    if (res.body === "Arquivo-nao-encontrado") {
      throw new Error("comprarpremium: file not found");
    }
    if (!/^https?:\/\//i.test(res.body)) {
      throw new Error(`comprarpremium: no download link (HTTP ${res.status})`);
    }
    return { url: res.body };
  },
});
