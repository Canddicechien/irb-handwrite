// Shared researcher password for self-hosted (school server) deployments.
// On the Sites platform the oai-authenticated-user-* headers come from the platform; when self-hosted,
// anyone could send them, so they are always stripped and only re-added after a valid signed cookie.
type AuthEnv = { IRB_PASSWORD_HASH?: string; IRB_SESSION_SECRET?: string };

const USER_HEADERS = [
  "oai-authenticated-user-id",
  "oai-authenticated-user-email",
  "oai-authenticated-user-full-name",
  "oai-authenticated-user-full-name-encoding",
];
const SIGN_IN = "/signin-with-chatgpt";
const SIGN_OUT = "/signout-with-chatgpt";
const COOKIE = "__irb_researcher";
const SESSION_HOURS = 12;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 10;
const failures = new Map<string, { count: number; until: number }>();
const encoder = new TextEncoder();

export async function researcherAuth(request: Request, env: AuthEnv): Promise<Request | Response> {
  const url = new URL(request.url);
  const secure = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https" || (request.headers.get("cf-visitor") ?? "").includes("https");
  if (url.pathname === SIGN_IN) {
    return request.method === "POST" ? signIn(request, env, secure) : loginPage(safeReturn(url.searchParams.get("return_to")), env.IRB_PASSWORD_HASH ? "" : "伺服器尚未設定研究者密碼，請先執行「伺服器設定.cmd」。");
  }
  if (url.pathname === SIGN_OUT) return redirect("/", cookie("", 0, secure));
  if (url.pathname === "/callback") return new Response(null, { status: 404 });

  const headers = new Headers(request.headers);
  for (const name of USER_HEADERS) headers.delete(name);
  // Behind cloudflared or a reverse proxy the request URL is the local plain-http one, so the API's
  // same-origin check (Origin vs request URL) would refuse every browser POST. When Origin matches the
  // public address the proxy forwarded, it is same-site: drop it so that check passes. Others stay and are refused.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (host && request.headers.get("origin") === `${secure ? "https" : "http"}://${host}`) headers.delete("origin");
  const signedIn = !!env.IRB_SESSION_SECRET && (await validSession(request.headers.get("cookie"), env.IRB_SESSION_SECRET));
  // Participants only ever open /sign/<token>; the creator page goes straight to the password form.
  if (!signedIn && url.pathname === "/" && request.method === "GET") return redirect(`${SIGN_IN}?return_to=%2F`);
  if (signedIn) {
    headers.set("oai-authenticated-user-id", "researcher");
    headers.set("oai-authenticated-user-email", "researcher@irb.local");
    headers.set("oai-authenticated-user-full-name", encodeURIComponent("研究者"));
    headers.set("oai-authenticated-user-full-name-encoding", "percent-encoded-utf-8");
  }
  // The body is read in full here: if the app refuses a request before reading it (not signed in, too
  // large), the local wrangler proxy breaks that connection and fails the next POST with
  // "worker restarted mid-request". Uploads are capped at 12 MB, so buffering is fine.
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  return new Request(request.url, { method: request.method, headers, body, redirect: request.redirect });
}

async function signIn(request: Request, env: AuthEnv, secure: boolean): Promise<Response> {
  const form = await request.formData().catch(() => null);
  const returnTo = safeReturn(String(form?.get("return_to") ?? "/"));
  if (!env.IRB_PASSWORD_HASH || !env.IRB_SESSION_SECRET) return loginPage(returnTo, "伺服器尚未設定研究者密碼，請先執行「伺服器設定.cmd」。", 503);

  const client = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const record = failures.get(client);
  if (record && record.until > Date.now()) return loginPage(returnTo, `嘗試次數過多，請 ${LOCK_MINUTES} 分鐘後再試。`, 429);

  if (!(await verifyPassword(String(form?.get("password") ?? ""), env.IRB_PASSWORD_HASH))) {
    if (failures.size > 1000) failures.clear();
    const count = (record && record.until > 0 && record.until <= Date.now() ? 0 : record?.count ?? 0) + 1;
    failures.set(client, { count, until: count >= MAX_FAILURES ? Date.now() + LOCK_MINUTES * 60_000 : 0 });
    return loginPage(returnTo, "密碼不正確。", 401);
  }
  failures.delete(client);
  const expires = Date.now() + SESSION_HOURS * 3_600_000;
  return redirect(returnTo, cookie(`${expires}.${await sign(env.IRB_SESSION_SECRET, String(expires))}`, SESSION_HOURS * 3600, secure));
}

// Format written by `local-tool.mjs setup-server`: pbkdf2-sha256:<iterations>:<salt b64>:<hash b64>.
async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterations, salt, expected] = stored.split(":");
  if (scheme !== "pbkdf2-sha256" || !salt || !expected) return false;
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64(salt), iterations: Number(iterations) }, key, 256);
  return sameBytes(new Uint8Array(bits), fromBase64(expected));
}

async function sign(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toBase64(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`researcher:${value}`)))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function validSession(cookieHeader: string | null, secret: string): Promise<boolean> {
  const value = cookieHeader?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const [expires, signature] = value?.split(".") ?? [];
  if (!expires || !signature || Number(expires) < Date.now()) return false;
  return sameBytes(encoder.encode(await sign(secret, expires)), encoder.encode(signature));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const fromBase64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

function cookie(value: string, maxAge: number, secure: boolean): string {
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function redirect(location: string, setCookie?: string): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (setCookie) headers.set("Set-Cookie", setCookie);
  return new Response(null, { status: 303, headers });
}

function safeReturn(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";
  try {
    const url = new URL(value, "https://app.local");
    if (url.origin !== "https://app.local" || [SIGN_IN, SIGN_OUT, "/callback"].includes(url.pathname)) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function loginPage(returnTo: string, message: string, status = 200): Response {
  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>研究者登入</title>
<style>body{margin:0;font-family:Arial,"Microsoft JhengHei",sans-serif;background:#f3f3f3;color:#111;display:grid;place-items:center;min-height:100dvh}
form{background:#fff;border:1px solid #ccc;border-radius:6px;padding:24px;width:min(340px,calc(100vw - 32px));box-sizing:border-box}
h1{font-size:20px;font-weight:500;margin:0 0 16px}label{display:block;font-size:14px;margin-bottom:6px}
input{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:10px;border:1px solid #aaa;border-radius:4px}
button{margin-top:14px;width:100%;min-height:44px;font:inherit;background:#222;color:#fff;border:0;border-radius:4px;cursor:pointer}
.error{color:#a00;font-size:14px;margin:0 0 12px}</style></head><body>
<form method="post" action="${SIGN_IN}"><h1>研究者登入</h1>${message ? `<p class="error" role="alert">${escapeHtml(message)}</p>` : ""}
<label for="password">研究者密碼</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<input type="hidden" name="return_to" value="${escapeHtml(returnTo)}"><button type="submit">登入</button></form></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
