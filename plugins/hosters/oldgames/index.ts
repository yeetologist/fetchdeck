import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import { accountError, blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?old-games\\.com/(?:getfile|getfree)/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const GETFILE = "https://www.old-games.com/getfile";
/** The site shows the access-code input (`name="acc"`) when the cookie is absent or unknown. */
const LOGIN_FIELD_RE = /name="acc"/i;
const MAX_WAIT_SECS = 600;

interface FileMeta {
  readonly filename: string;
  readonly sizeBytes?: number;
}

function extractMeta(html: string, fid: string): FileMeta {
  const titled = /<title>([^<>"]*?) \(Download, \d+(?:\.\d+)? ?(?:KB|MB|GB)\)<\/title>/i.exec(
    html,
  )?.[1];
  const rawTitle = titled ?? /<title>(.*?)<\/title>/i.exec(html)?.[1];
  const rawSize = /(\d+(?:\.\d+)? ?(?:KB|MB|GB))/i.exec(html)?.[1];
  const sizeBytes = parseHumanSize(rawSize);
  let name = rawTitle ? decodeHtmlEntities(rawTitle).trim() : fid;
  if (rawSize && name.endsWith(`, ${rawSize}`)) {
    name = name.slice(0, name.length - rawSize.length - 2).trim();
  }
  return { filename: `${fid}_${name}`, sizeBytes };
}

export default defineHosterPlugin({
  manifest: {
    id: "oldgames",
    name: "Old-Games.com",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // The premium access code lives in the password field and is sent as the `acc` cookie.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const resp = await ctx.http.fetch(`${GETFILE}/10`, {
        headers: { Cookie: `acc=${account.password}` },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`old-games.com login check returned HTTP ${resp.status}`);
      }
      if (LOGIN_FIELD_RE.test(resp.text)) {
        throw accountError("invalid", "old-games.com rejected the access code");
      }
      return { valid: true, premium: true, session: account.password };
    });
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const resp = await ctx.http.fetch(`https://www.old-games.com/getfile/${fid}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`old-games.com returned HTTP ${resp.status}`);
    }
    const meta = extractMeta(resp.text, fid);
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url, account) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid old-games.com url");
    }
    if (account?.session !== undefined) {
      // Premium: the file page itself carries the link; no countdown and no captcha.
      const resp = await ctx.http.fetch(`https://www.old-games.com/getfile/${fid}`, {
        headers: { Cookie: `acc=${account.session}` },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (LOGIN_FIELD_RE.test(resp.text)) {
        // A stored code the site no longer honours: log in once more instead of looping.
        throw accountError("invalid", "old-games.com session is stale");
      }
      if (resp.status === 404 || resp.status === 410) {
        throw new Error("file not found on old-games.com");
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`old-games.com returned HTTP ${resp.status}`);
      }
      const link =
        /"(https?:\/\/[a-z0-9-]+\.old-games\.com\/[^<>"]*?)"/i.exec(resp.text)?.[1] ??
        /"(https?:\/\/[^<>"]*?)">DOWNLOAD/i.exec(resp.text)?.[1];
      if (!link) {
        throw new Error("old-games.com premium download link not found");
      }
      return {
        url: decodeHtmlEntities(link),
        filename: extractMeta(resp.text, fid).filename,
      };
    }
    const info = await ctx.http.fetch(`https://www.old-games.com/getfile/${fid}`);
    if (isChallenge(info)) {
      throw blockedError();
    }
    if (info.status === 404 || info.status === 410) {
      throw new Error("file not found on old-games.com");
    }
    if (info.status < 200 || info.status >= 300) {
      throw new Error(`old-games.com returned HTTP ${info.status}`);
    }

    const free = await ctx.http.fetch(`https://www.old-games.com/getfree/${fid}`, {
      headers: { Referer: `https://www.old-games.com/getfile/${fid}` },
    });
    if (isChallenge(free)) {
      throw blockedError();
    }
    if (/Download limit exceeded/i.test(free.text)) {
      throw new Error("old-games.com download limit exceeded");
    }
    if (free.status < 200 || free.status >= 300) {
      throw new Error(`old-games.com getfree returned HTTP ${free.status}`);
    }

    const rawLink =
      /"(https?:\/\/[a-z0-9-]+\.old-games\.com\/[^<>"]*?)"/i.exec(free.text)?.[1] ??
      /"(https?:\/\/[^<>"]*?)">DOWNLOAD/i.exec(free.text)?.[1];
    if (!rawLink) {
      throw new Error("old-games.com download link not found");
    }

    const waitStr = /var count = (\d+);/.exec(free.text)?.[1];
    if (waitStr) {
      const waitSecs = Number.parseInt(waitStr, 10);
      if (Number.isFinite(waitSecs) && waitSecs > MAX_WAIT_SECS) {
        throw new Error("old-games.com wait time too long");
      }
      if (Number.isFinite(waitSecs) && waitSecs > 0) {
        await ctx.wait(waitSecs);
      }
    }

    return {
      url: decodeHtmlEntities(rawLink),
      filename: extractMeta(info.text, fid).filename,
      headers: { Referer: free.finalUrl || `https://www.old-games.com/getfree/${fid}` },
    };
  },
});
