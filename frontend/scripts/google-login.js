// Google 登录离开本站、再回来的那一段。授权在 Google 和 Supabase 的页面上进行，本页会关掉，所以换令牌用的
// verifier 和登录后要回到哪里，先记在本机。回来的地址是 /notes?code=…（邮件里的登录链接也用这个地址，已在
// Supabase 的允许名单里），router.js 一启动就用 captureGoogleReturn 取走，转到档案页的登录卡片；换令牌、进入
// 账号在 notes-cloud.js。
//
// 用 localStorage 而不是 sessionStorage：装到主屏幕的应用从 Google 回来时，可能换了一个窗口。

const PENDING_KEY = "botc-google-login";
// Supabase 的授权几分钟就过期，放得更久的没有用。
const PENDING_MAX_MS = 10 * 60 * 1000;
// Google 不让在这些应用自带的浏览器里登录（disallowed_useragent），点了只会看到报错。
const EMBEDDED_BROWSER = /MicroMessenger|\bQQ\/|Weibo|DingTalk|FBAN|FBAV|Instagram|\bLine\/|; wv\)/i;

let returnPath = "";
let returned = null;

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function canUseGoogleLogin() {
  return Boolean(globalThis.crypto?.subtle) && !EMBEDDED_BROWSER.test(window.navigator?.userAgent || "");
}

/** 档案页告诉这里登录后要回到哪个站内地址（没有就是 ""）。 */
export function setLoginReturn(path) {
  returnPath = path;
}

/** 记下这一次登录，返回要打开的授权地址。存不下时抛错：那样回来也登录不了。 */
export async function prepareGoogleLogin(supabaseUrl) {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  window.localStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, returnPath, at: Date.now() }));
  const query = new URLSearchParams({
    provider: "google",
    redirect_to: `${window.location.origin}/notes`,
    code_challenge: base64Url(new Uint8Array(digest)),
    code_challenge_method: "s256",
    prompt: "select_account",
  });
  return `${supabaseUrl}/auth/v1/authorize?${query}`;
}

function readPending() {
  try {
    const pending = JSON.parse(window.localStorage.getItem(PENDING_KEY) || "null");
    const age = Date.now() - pending?.at;
    return typeof pending?.verifier === "string" && age >= 0 && age < PENDING_MAX_MS ? pending : null;
  } catch {
    return null;
  }
}

/**
 * 页面是从 Google 回来的：取走结果，把地址换成档案页的登录卡片，返回 true。授权码只留在内存里。
 * 邮件里的登录链接（#access_token=、#error=）不归这里管。
 */
export function captureGoogleReturn() {
  const { pathname, search, hash } = window.location;
  if (!/^\/(?:notes\/?)?$/.test(pathname)) return false;
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(String(hash || "").slice(1));
  if (fragment.has("access_token")) return false;
  const pending = readPending();
  const code = query.get("code") || "";
  // 邮件链接失效也用 #error= 报，那时可能正好有一次没走完的 Google 登录。
  const failed = query.has("error") ||
    Boolean(pending && fragment.has("error") && fragment.get("error_code") !== "otp_expired");
  if (!code && !failed) return false;

  try {
    window.localStorage.removeItem(PENDING_KEY);
  } catch {
    // 留着也只能用一次，过几分钟就不认了。
  }
  returned = {
    code: failed ? "" : code,
    verifier: pending?.verifier || "",
    denied: (query.get("error") || fragment.get("error")) === "access_denied",
  };
  const back = typeof pending?.returnPath === "string" ? pending.returnPath : "";
  window.history.replaceState({}, "", `/profile${back ? `?return=${encodeURIComponent(back)}` : ""}#account`);
  return true;
}

/** captureGoogleReturn 取到的结果，只给一次。 */
export function takeGoogleReturn() {
  const result = returned;
  returned = null;
  return result;
}
