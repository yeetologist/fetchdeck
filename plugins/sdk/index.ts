export type PluginKind = "hoster" | "decrypter" | "multihost";

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly kind: PluginKind;
  readonly urlPatterns: readonly string[];
  readonly minHostApi?: number;
  readonly preferYtdlp?: boolean;
}

export interface HttpRequestOptions {
  readonly method?: "GET" | "POST" | "HEAD";
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly finalUrl: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly text: string;
}

export type CaptchaChallenge =
  | {
      readonly kind: "image";
      readonly mime: string;
      readonly dataBase64: string;
      readonly hint?: string;
    }
  | {
      readonly kind: "token";
      readonly provider: string;
      readonly siteKey: string;
      readonly pageUrl: string;
    };

export interface HtmlElement {
  readonly text: string;
  readonly html: string;
  readonly attrs: Readonly<Record<string, string>>;
}

export interface AesDecryptOptions {
  readonly mode: "ecb" | "cbc";
  readonly key: string;
  readonly iv?: string;
  readonly data: string;
}

export interface ContentCipher {
  readonly alg: "aes-128-ctr";
  readonly key: string;
  readonly iv: string;
}

export interface HostContext {
  readonly http: {
    fetch(url: string, options?: HttpRequestOptions): Promise<HttpResponse>;
  };
  readonly html: {
    select(source: string, selector: string): ReadonlyArray<HtmlElement>;
  };
  readonly crypto: {
    aesDecrypt(options: AesDecryptOptions): string;
  };
  readonly log: {
    debug(message: string): void;
    info(message: string): void;
    warn(message: string): void;
    error(message: string): void;
  };
  readonly captcha: {
    solve(challenge: CaptchaChallenge): Promise<string>;
  };
  readonly cache: {
    get(key: string): string | undefined;
    set(key: string, value: string, ttlSeconds: number): void;
  };
  wait(seconds: number): Promise<void>;
  flag(name: string): boolean;
}

export type OnlineState = "online" | "offline" | "unknown";

export interface OnlineCheckResult {
  readonly state: OnlineState;
  readonly filename?: string;
  readonly sizeBytes?: number;
}

export interface ResolvedDownload {
  readonly url: string;
  readonly filename?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cipher?: ContentCipher;
  readonly hls?: boolean;
}

export interface AccountCredentials {
  readonly username: string;
  readonly password: string;
  readonly session?: string;
}

export interface AccountInfo {
  readonly valid: boolean;
  readonly premium?: boolean;
  readonly expiresAt?: number;
  readonly trafficLeftBytes?: number;
  readonly session?: string;
  readonly hosts?: readonly string[];
}

export type AccountErrorKind = "invalid" | "quota";

export function accountError(kind: AccountErrorKind, message: string): Error {
  return new Error(`[fetchdeck-account:${kind}] ${message}`);
}

export function hostUnavailableError(message: string): Error {
  return new Error(`[fetchdeck-account:host-unavailable] ${message}`);
}

export function blockedError(detail?: string): Error {
  return new Error(detail ? `blocked by bot protection: ${detail}` : "blocked by bot protection");
}

const CHALLENGE_MARKERS = [
  "cf-chl",
  "Just a moment",
  "ddos-guard",
  "DDoS-Guard",
  "challenge-platform",
] as const;

export function isChallenge(resp: HttpResponse): boolean {
  if (resp.status !== 403 && resp.status !== 503) {
    return false;
  }
  return CHALLENGE_MARKERS.some((marker) => resp.text.includes(marker));
}

export type DecryptedLink =
  | string
  | {
      readonly url: string;
      readonly filename?: string;
      readonly sizeBytes?: number;
    };

export type DecryptResult =
  | readonly string[]
  | {
      readonly packageName?: string;
      readonly links: readonly DecryptedLink[];
    };

export interface HosterPlugin {
  readonly manifest: PluginManifest & { readonly kind: "hoster" };
  canHandle(url: string): boolean;
  login?(ctx: HostContext, account: AccountCredentials): Promise<AccountInfo>;
  checkOnline(
    ctx: HostContext,
    url: string,
    account?: AccountCredentials,
  ): Promise<OnlineCheckResult>;
  resolveDownload(
    ctx: HostContext,
    url: string,
    account?: AccountCredentials,
  ): Promise<ResolvedDownload>;
}

export interface DecrypterPlugin {
  readonly manifest: PluginManifest & { readonly kind: "decrypter" };
  canHandle(url: string): boolean;
  decryptLinks(ctx: HostContext, url: string): Promise<DecryptResult>;
}

export interface MultihostPlugin {
  readonly manifest: PluginManifest & { readonly kind: "multihost" };
  login(ctx: HostContext, account: AccountCredentials): Promise<AccountInfo>;
  resolveDownload(
    ctx: HostContext,
    url: string,
    account: AccountCredentials,
  ): Promise<ResolvedDownload>;
}

export function defineHosterPlugin(plugin: HosterPlugin): HosterPlugin {
  return plugin;
}

export function defineDecrypterPlugin(plugin: DecrypterPlugin): DecrypterPlugin {
  return plugin;
}

export function defineMultihostPlugin(plugin: MultihostPlugin): MultihostPlugin {
  return plugin;
}
