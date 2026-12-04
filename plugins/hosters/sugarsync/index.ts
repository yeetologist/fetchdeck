import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?sugarsync\\.com/pf/(D[\\d_]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

function extractSessionId(headers: Readonly<Record<string, string>>): string | undefined {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "set-cookie") {
      const match = /JSESSIONID=([^;,\s]+)/i.exec(value);
      if (match) {
        return match[1];
      }
    }
  }
  return undefined;
}

function unescapeDwr(input: string): string {
  return input
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/")
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
}

function extractJsonField(source: string, key: string): string | undefined {
  const re = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`, "i");
  const match = re.exec(source);
  return match ? decodeHtmlEntities(match[1]).trim() : undefined;
}

async function fetchSugarSyncInfo(
  ctx: HostContext,
  url: string,
): Promise<
  | { found: false }
  | { found: true; fid: string; filename?: string; sizeBytes?: number; token?: string }
> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { found: false };
  }
  const fid = match[1];
  const pageUrl = `https://www.sugarsync.com/pf/${fid}`;
  const resp = await ctx.http.fetch(pageUrl, {
    headers: { Cookie: "lang=en" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`sugarsync returned HTTP ${resp.status}`);
  }

  const sessionId = extractSessionId(resp.headers);
  const someValuesId =
    /id=["']someValuesId["'][^>]*value=["']([^"']+)["']/i.exec(resp.text)?.[1] ?? "";
  const looksOffline = /class=["']pf-error-information-message["']/i.test(resp.text);
  if (!sessionId) {
    if (looksOffline) {
      return { found: false };
    }
    throw new Error("sugarsync session cookie missing");
  }

  const body = [
    "callCount=1",
    `page=/pf/${fid}`,
    `httpSessionId=${sessionId}`,
    "scriptSessionId=",
    "c0-scriptName=publicLinkPage",
    "c0-methodName=landingPagePublicLink",
    "c0-id=0",
    "c0-param0=boolean:false",
    "c0-param1=boolean:false",
    `c0-param2=string:https%3A%2F%2Fwww.sugarsync.com%2Fpf%2F${fid}`,
    `c0-param3=string:${someValuesId}`,
    "batchId=0",
  ].join("\n");

  const dwrResp = await ctx.http.fetch(
    "https://www.sugarsync.com/dwr/call/plaincall/publicLinkPage.landingPagePublicLink.dwr",
    {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        Referer: pageUrl,
      },
      body,
    },
  );
  if (isChallenge(dwrResp)) {
    throw blockedError();
  }
  if (dwrResp.status === 404 || dwrResp.status === 410) {
    return { found: false };
  }
  if (dwrResp.status < 200 || dwrResp.status >= 300) {
    throw new Error(`sugarsync DWR returned HTTP ${dwrResp.status}`);
  }

  const unescaped = unescapeDwr(dwrResp.text);
  if (/error_no_public"|error_msg"/i.test(unescaped)) {
    return { found: false };
  }

  const filename = extractJsonField(unescaped, "jsonPublicFileName");
  const sizeStr = extractJsonField(unescaped, "publicFileSize");
  const token = extractJsonField(unescaped, "token");
  if (!filename && !sizeStr && looksOffline) {
    return { found: false };
  }
  return {
    found: true,
    fid,
    filename: filename || fid,
    sizeBytes: parseHumanSize(sizeStr),
    token,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "sugarsync",
    name: "SugarSync",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const info = await fetchSugarSyncInfo(ctx, url);
    if (!info.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.filename,
      sizeBytes: info.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const info = await fetchSugarSyncInfo(ctx, url);
    if (!info.found) {
      throw new Error("file not found on sugarsync");
    }
    if (!info.token) {
      throw new Error("sugarsync download token not found");
    }
    const token = encodeURIComponent(info.token);
    return {
      url: `https://www.sugarsync.com/pf/${info.fid}?token=${token}&customData=${token}`,
      filename: info.filename,
      headers: {
        Referer: `https://www.sugarsync.com/pf/${info.fid}`,
      },
    };
  },
});
