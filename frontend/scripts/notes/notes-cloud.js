// 云同步：邮箱验证码或 Google 登录（Supabase Auth）+ 把对局同步到 Supabase 表 public.notes_games。
//
// 只用 fetch 调 Supabase 的 REST 接口（/auth/v1、/rest/v1），不引入 supabase-js（前端没有打包工具，
// CSP 也不允许外部脚本）。本地 localStorage 仍是主存储：没登录、断网或云端出错时，对局照常保存在本机，
// 下次同步时再合并。合并规则见 notes-cloud-merge.js。
//
// 登录令牌使用独立存储。对局、删除标记、同步基线和待处理冲突保存在当前账号的笔记空间内。

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../cloud-config.js";
import { canUseGoogleLogin, prepareGoogleLogin, takeGoogleReturn } from "../google-login.js";
import { notesAuthStorageKey, state as app } from "../state.js";
import { NOTES_SCHEMA_VERSION, supportsNotesVersion } from "./notes-backup.js";
import {
  commitNotesCloudChanges, ensureNotesState, flushNotesState, getLegacyNotesCleanup, getNotesDeletedGameIds,
  getNotesImportOptions, getNotesSpaceId, getNotesSpaceToken, getNotesSyncMetadata, normalizeGame, onNotesSaved,
  protectedGameIds, resolveNotesImport, stageCloudGames, switchNotesSpace,
} from "../notes-state.js";
import { createId } from "../utils.js";
import { contentDigest, hasGameDigest, localGameDigest, refreshGameDigest, storedVersion } from "./notes-cloud-digest.js";
import { getGameDigest, getGameVersion, isNewerFormatRow, planCloudGame, toTime } from "./notes-cloud-merge.js";
import { createPace, yieldToPage } from "./notes-pace.js";
import { legacyNotesAuthStorageKey, notesSpaceKey, readStoredNotesSession } from "./notes-spaces.js";
import { accountsToCheck, noteAccountChecked, countLeftoverGames, dropLeftoverGames, forgetDeletedAccount, keepLeftoverGames, noteDeletedAccount, tidyDeletedAccounts } from "./notes-deleted-accounts.js";
import { readGamesOnce, stringifyGame } from "./notes-snapshot-texts.js";
import { copyStoryShield } from "./notes-story-shield.js";

export const cloudStorageKey = notesAuthStorageKey;
const TABLE_PATH = "/rest/v1/notes_games";
const MANIFEST_FIELDS = "game_id,deleted,client_updated_at,schema_version,revision,updated_at";
const PUSH_DELAY_MS = 4000;
const REQUEST_TIMEOUT_MS = 20000;
// Coming back to the page (visibilitychange / online) syncs at most this often.
const RESUME_SYNC_INTERVAL_MS = 30000;
// 自己的账号是不是申请了删除：别的设备也可能申请或撤销，同步时隔这么久顺带问一次
const LEAVING_INTERVAL_MS = 10 * 60 * 1000;
// Google's page has not opened by then (it is blocked on some networks): the login form can be used again.
const GOOGLE_OPEN_MS = 8000;
const PULL_CHUNK_SIZE = 20;
// The list is read in pages (PostgREST caps a response at its max-rows, 1000 on Supabase by default). A short
// page ends the list, so this must not be larger than the project's max-rows.
const LIST_PAGE_SIZE = 500;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SYNC_ATTEMPTS = 3;
// A game edited while its digest was being worked out: wait for a pause in the editing and go again, this many times.
const DIGEST_ATTEMPTS = 5;
const DIGEST_RETRY_MS = 300;
// Every row this client writes to needs its server revision; one without (or with a format this client does
// not know) is left alone.
function compatibleRow(row) {
  return Number.isSafeInteger(row.revision) && row.revision > 0 &&
    Number.isSafeInteger(row.schema_version) && !isNewerFormatRow(row, NOTES_SCHEMA_VERSION);
}

const ui = {
  // "email": 输入邮箱；"code": 输入验证码
  step: "email",
  email: "",
  code: "",
  // true: 邮箱登录进行中；"google": 正在去 Google，或正在用它给的授权码登录
  busy: false,
  // 云端开着 Google 登录、这个浏览器也能用：登录卡片上才有它的按钮
  google: false,
  // { tone: "info" | "error", text }
  message: null,
  status: "idle", // idle | syncing | offline | error
  error: "",
  // Games the last sync left alone (saved by a newer version of the app, or unreadable here).
  skipped: 0,
  recoverable: [],
  // 「删除账号」打开着：{ busy: "loading" | "requesting" | "", counts（哪天到期，会一起消失的有多少）, agreed, error }
  deletion: null,
  // 正在撤销删除
  restoring: false,
  // 正在处理已删除账号留在本机的对局
  settling: false,
};

let session;
let initialized = false;
let syncTask = null;
let actionTask = null;
let refreshTask = null;
let authAttempt = 0;
let googleCheck = null;
let pushTimer = null;
let applyingCloud = false;
// Set when a sync changed the local games (the page should redraw them); read with takeCloudDataChange.
let dataChanged = false;
const listeners = new Set();

export class CloudError extends Error {
  constructor(message, { status = 0, code = "", signedOut = false } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.signedOut = signedOut;
  }
}

function readJson(key) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || "null");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (error) {
    console.warn("Could not read the cloud sync settings", error);
    return null;
  }
}

function isValidSession(session) {
  return Boolean(
    session &&
      typeof session.access_token === "string" && session.access_token &&
      typeof session.refresh_token === "string" && session.refresh_token &&
      typeof session.user?.id === "string" && session.user.id,
  );
}

function readSession() {
  try {
    return readStoredNotesSession(window.localStorage);
  } catch {
    return null;
  }
}

function userId(value) {
  return value?.user?.id || "";
}

function adoptSession(next) {
  const changed = userId(session) !== userId(next);
  session = next;
  if (changed) {
    authAttempt += 1;
    window.clearTimeout(pushTimer);
    pushTimer = null;
    syncTask = null;
    actionTask = null;
    refreshTask = null;
    dataChanged = false;
    Object.assign(ui, { step: "email", email: "", code: "", busy: false, message: null,
      status: "idle", error: "", skipped: 0, recoverable: [], deletion: null });
  }
  switchNotesSpace(userId(next));
  return changed;
}

function getSession() {
  if (session === undefined) {
    const initial = readSession();
    try {
      const storage = window.localStorage;
      if (storage.getItem(cloudStorageKey) === null) {
        // Move the existing session once. Never expose a login from this version to an old tab.
        storage.setItem(cloudStorageKey, JSON.stringify({ session: initial }));
        const legacy = readJson(legacyNotesAuthStorageKey);
        if (isValidSession(legacy?.session) && legacy.session.refresh_token === initial?.refresh_token) {
          storage.setItem(legacyNotesAuthStorageKey, JSON.stringify({ ...legacy, session: null }));
        }
      }
    } catch (error) {
      console.warn("Could not migrate the cloud login", error);
    }
    adoptSession(initial);
  }
  return session;
}

/**
 * Takes over the login as another tab left it, and returns whose it is ("" when signed out). For a page that uses the
 * account without syncing the notes (rooms/guest.js); /notes hears of it by itself (handleAuthStorage).
 */
export function adoptStoredSession() {
  const stored = readSession();
  if (userId(stored) !== userId(getSession())) adoptSession(stored);
  return userId(stored);
}

function setSession(next) {
  window.localStorage.setItem(cloudStorageKey, JSON.stringify({ session: next }));
  adoptSession(next);
}

function getContext() {
  return { userId: userId(getSession()), spaceToken: getNotesSpaceToken() };
}

function isCurrent(context) {
  return context.spaceToken === getNotesSpaceToken() &&
    context.userId === getNotesSpaceId() && context.userId === userId(getSession()) && context.userId === userId(readSession());
}

function requireCurrent(context) {
  if (!isCurrent(context)) throw new CloudError("账号已切换。", { code: "account_changed" });
}

// The lists are copies, to be changed and committed. The entries in them are shared: replace them, never change them.
function getSync() {
  const sync = getNotesSyncMetadata();
  return { bases: { ...sync.bases }, conflicts: { ...sync.conflicts } };
}

function lastSyncKey(accountId) {
  return notesSpaceKey(accountId) + ":last-sync";
}

function lastSyncTime(accountId) {
  try {
    return window.localStorage.getItem(lastSyncKey(accountId)) || "";
  } catch {
    return "";
  }
}

function notify() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.warn("Cloud sync listener failed", error);
    }
  });
}

export function takeCloudDataChange() {
  const changed = dataChanged;
  dataChanged = false;
  return changed;
}

export function onCloudChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCloudState() {
  const cached = getSession();
  const currentScope = userId(cached) === getNotesSpaceId();
  const current = currentScope ? cached : null;
  const { conflicts } = getSync();
  const options = getNotesImportOptions();
  // email / code are what is typed in the login form; accountEmail is who is signed in.
  return {
    ...ui,
    ...(!currentScope ? { email: "", code: "", message: null, status: "idle", error: "", skipped: 0, recoverable: [], deletion: null } : {}),
    configured: Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY),
    signedIn: Boolean(current),
    accountEmail: current?.user?.email || "",
    lastSyncedAt: current ? lastSyncTime(userId(current)) : "",
    guestImport: current ? options.guest || 0 : 0,
    unclaimed: options.pending || 0,
    legacyCleanup: getLegacyNotesCleanup(),
    leftover: countLeftoverGames(),
    // 申请了删除、还能撤销：哪天到期
    leavingAt: current && leaving.account === userId(current) ? leaving.answer.me || "" : "",
    conflicts: Object.entries(conflicts).map(([id, conflict]) => ({
      id,
      title: conflict.local?.title || conflict.remote?.title || id,
      localTitle: conflict.local?.title,
      remoteTitle: conflict.remote?.title,
      localDeleted: !conflict.local,
      remoteDeleted: !conflict.remote,
    })),
  };
}

export function setCloudDraft(field, value) {
  if (field === "email" || field === "code") {
    ui[field] = String(value || "");
  }
  if (field === "agree" && ui.deletion) {
    ui.deletion.agreed = value === true;
  }
}

function setMessage(tone, text) {
  ui.message = text ? { tone, text } : null;
}

// ---------------------------------------------------------------------------------------------------
// HTTP（对局分享 notes-share.js 也用这两个：cloudRequest 只带 apikey，authedCloudRequest 带登录令牌并会刷新）

// body: a value, or its JSON text. maxBytes: a response longer than this (characters of its text) is refused with
// code "too_large".
async function request(path, { method = "GET", body, token = "", headers = {}, maxBytes = 0 } = {}) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  let response;
  try {
    response = await globalThis.fetch(`${SUPABASE_URL}${path}`, {
      method,
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
      signal: controller?.signal,
      cache: "no-store",
    });
  } catch (error) {
    const timeout = error?.name === "AbortError";
    throw new CloudError(timeout ? "云端响应超时。对局仍保存在本机。" : "连不上云端。对局仍保存在本机。",
      { code: timeout ? "timeout" : "network" });
  } finally {
    if (timer) {
      window.clearTimeout(timer);
    }
  }

  const text = await response.text();
  if (maxBytes && text.length > maxBytes) {
    throw new CloudError("云端返回的数据太大。", { status: response.status, code: "too_large" });
  }
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const code = String(data?.error_code || data?.code || data?.error || "");
    const detail = String(data?.msg || data?.message || data?.error_description || "");
    const error = new CloudError(detail || `请求失败（${response.status}）`, { status: response.status, code });
    throw error;
  }
  return data;
}

function describeAuthError(error, fallback) {
  if (error.code === "network") {
    return "连不上云端，请检查网络后再试。";
  }
  if (error.status === 429 || /rate_limit/.test(error.code)) {
    return "发送太频繁，请过一会儿再试。";
  }
  if (/otp_expired|invalid|expired/i.test(`${error.code} ${error.message}`) && fallback === "verify") {
    return "验证码错误或已过期，请重新获取。";
  }
  if (/email_address_invalid|validation_failed/.test(error.code)) {
    return "邮箱格式不对。";
  }
  if (/signup_disabled|otp_disabled|email_provider_disabled/.test(error.code)) {
    return "云端没有开放邮箱登录，请在 Supabase 后台启用 Email 登录。";
  }
  return fallback === "verify" ? `登录失败：${error.message}` : `发送失败：${error.message}`;
}

function storeSession(data) {
  if (!isValidSession(data)) {
    throw new CloudError("登录返回的数据不完整。");
  }
  const expiresAt = Number(data.expires_at) || Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600);
  setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: expiresAt,
    user: { id: data.user.id, email: data.user.email || "" },
  });
}

async function refreshWithSession(context, current) {
  try {
    const data = await request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: { refresh_token: current.refresh_token },
    });
    requireCurrent(context);
    const latest = readSession();
    if (latest.refresh_token !== current.refresh_token) return latest.access_token;
    if (userId(data) !== context.userId) throw new CloudError("登录账号不一致。");
    storeSession(data);
    return getSession().access_token;
  } catch (error) {
    const refused = error.status && error.status < 500 && error.status !== 429;
    const gone = refused && await isAccountGone(context.userId);
    requireCurrent(context);
    const latest = readSession();
    if (latest.refresh_token !== current.refresh_token) return latest.access_token;
    if (!refused) throw error;
    if (gone) throw leaveDeletedAccount(context.userId);
    setSession(null);
    setMessage("error", "登录已过期，请重新登录。");
    notify();
    throw new CloudError("登录已过期，请重新登录。", { signedOut: true });
  }
}

function refreshSession(context, rejectedToken = "") {
  const current = sessionFor(context);
  if (rejectedToken && current.access_token !== rejectedToken) return current.access_token;
  if (refreshTask) return refreshTask.promise;
  const task = { promise: null };
  refreshTask = task;
  task.promise = refreshWithSession(context, current).finally(() => {
    if (refreshTask === task) refreshTask = null;
  });
  return task.promise;
}

function sessionFor(context) {
  const current = readSession();
  if (!context.userId) throw new CloudError("请先登录。", { signedOut: true });
  requireCurrent(context);
  return current;
}

async function getAccessToken(context) {
  const current = sessionFor(context);
  if (current.expires_at - 60 > Date.now() / 1000) {
    return current.access_token;
  }
  return refreshSession(context);
}

async function requestFor(context, path, options, token) {
  requireCurrent(context);
  const data = await request(path, { ...options, token });
  requireCurrent(context);
  return data;
}

async function authedRequest(path, options = {}, context = getContext()) {
  const token = await getAccessToken(context);
  try {
    return await requestFor(context, path, options, token);
  } catch (error) {
    if (error.status !== 401) throw error;
  }
  const freshToken = await refreshSession(context, token);
  return requestFor(context, path, options, freshToken);
}

function authRequestIsCurrent(attempt, context) {
  return attempt === authAttempt && isCurrent(context);
}

export { request as cloudRequest, authedRequest as authedCloudRequest };

// ---------------------------------------------------------------------------------------------------
// 登录 / 退出

export async function requestEmailCode(email = ui.email) {
  const context = getContext();
  const attempt = ++authAttempt;
  const address = String(email || "").trim();
  ui.email = address;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    setMessage("error", "请输入正确的邮箱地址。");
    notify();
    return false;
  }

  ui.busy = true;
  setMessage("", "");
  notify();
  try {
    const redirect = `${window.location.origin}/notes`;
    await request(`/auth/v1/otp?redirect_to=${encodeURIComponent(redirect)}`, {
      method: "POST",
      body: { email: address, create_user: true },
    });
    if (!authRequestIsCurrent(attempt, context)) return false;
    ui.step = "code";
    ui.code = "";
    setMessage(
      "info",
      `登录邮件已发送到 ${address}（也看看垃圾邮件）。在这台设备上点邮件里的链接即可登录；邮件里有数字验证码的话，也可以填在下面。`,
    );
    return true;
  } catch (error) {
    if (!authRequestIsCurrent(attempt, context)) return false;
    setMessage("error", describeAuthError(error, "send"));
    return false;
  } finally {
    if (authRequestIsCurrent(attempt, context)) {
      ui.busy = false;
      notify();
    }
  }
}

export async function verifyEmailCode(code = ui.code) {
  const context = getContext();
  const attempt = ++authAttempt;
  const token = String(code || "").replace(/\s+/g, "");
  ui.code = token;
  if (!/^\d{6,10}$/.test(token)) {
    setMessage("error", "请输入邮件里的数字验证码。");
    notify();
    return false;
  }
  if (!flushNotesState()) {
    setMessage("error", "本机还有改动未保存。请处理存储提示后再登录。");
    notify();
    return false;
  }

  ui.busy = true;
  setMessage("", "");
  notify();
  try {
    const data = await request("/auth/v1/verify", {
      method: "POST",
      body: { type: "email", email: ui.email, token },
    });
    if (!authRequestIsCurrent(attempt, context)) return false;
    storeSession(data);
    ui.step = "email";
    ui.code = "";
    setMessage("info", "已登录，正在同步…");
  } catch (error) {
    if (!authRequestIsCurrent(attempt, context)) return false;
    setMessage("error", describeAuthError(error, "verify"));
    ui.busy = false;
    notify();
    return false;
  }
  ui.busy = false;
  notify();
  void syncNow();
  return true;
}

export function changeEmail() {
  authAttempt += 1;
  ui.busy = false;
  ui.step = "email";
  ui.code = "";
  setMessage("", "");
  notify();
}

export async function signOut() {
  const current = getSession();
  if (!flushNotesState() && !window.confirm("有改动还未保存。现在退出会丢失这些改动。仍要退出吗？")) return false;
  authAttempt += 1;
  try {
    setSession(null);
    setMessage("info", "已退出登录，已返回游客空间。");
  } catch {
    adoptSession(null);
    setMessage("error", "已返回游客空间。浏览器阻止了清除登录缓存。");
  }
  notify();
  if (current) {
    try {
      await request("/auth/v1/logout?scope=local", { method: "POST", token: current.access_token });
    } catch {
      // The tokens are gone here either way.
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// 删除账号（supabase/migrations/20261230000000_account_deletion.sql，规则见 docs/login.md）

const DELETION_PATH = "/rest/v1/rpc/account_deletion";
const LEAVING_PATH = "/rest/v1/rpc/account_leaving";
const DELETED_ELSEWHERE = "这个账号已经删除，云端的数据不在了。";

// The deletion was due, or another device noticed first. When the cloud cannot tell, the account counts as still there.
const askAccountGone = async (accountId) => await request("/rest/v1/rpc/account_gone", { method: "POST", body: { account: accountId } }) === true;
const isAccountGone = (accountId) => askAccountGone(accountId).catch(() => false);

// An account that had signed out here before its deletion was due is noticed by no login and no sync. Its games can no
// longer be opened by then, so ask about it once a day.
let checkingAccounts = false;
let accountsCheckedAt = 0;
async function checkSignedOutAccounts() {
  if (checkingAccounts || window.navigator?.onLine === false || Date.now() - accountsCheckedAt < RESUME_SYNC_INTERVAL_MS) return;
  checkingAccounts = true;
  accountsCheckedAt = Date.now();
  let found = false;
  for (const id of accountsToCheck(userId(readSession()))) {
    try {
      if (await askAccountGone(id)) {
        noteDeletedAccount(id);
        found = true;
      } else noteAccountChecked(id);
    } catch (error) {
      if (!isNotInstalled(error)) break; // offline: next time
      noteAccountChecked(id);
    }
  }
  checkingAccounts = false;
  if (!found) return;
  await tidyDeletedAccounts();
  notify();
}

// Signs out of an account that no longer exists. Its games on this device stay until the user has chosen what to do with
// them (notes-deleted-accounts.js). Returns the error for whatever was still using the account.
function leaveDeletedAccount(accountId) {
  if (userId(readSession()) === accountId) {
    try {
      setSession(null);
    } catch {
      adoptSession(null);
    }
  }
  try {
    noteDeletedAccount(accountId);
  } catch (error) {
    console.warn("Could not note the deleted account", error);
  }
  setMessage("info", DELETED_ELSEWHERE);
  notify();
  tidyDeletedAccounts().catch((error) => console.warn("Could not clear a deleted account", error));
  return new CloudError(DELETED_ELSEWHERE, { signedOut: true });
}

const isUnanswered = (error) => ["network", "timeout"].includes(error.code);
const isNotInstalled = (error) => error.code === "PGRST202" || error.status === 404;

// 谁的账号在冷静期里。account：问的时候登录着谁；at：上次问的时间；missing：数据库里还没有这个函数，这个页面不再问。
let leaving = { account: "", at: 0, answer: {}, task: null, missing: false };

/**
 * Whose deletion is coming: { me, friends, teams, crews }, see account_leaving. Only extra information, so this never
 * fails: what cannot be read is as it was last seen, or nobody. fresh: ask even if the last answer is recent.
 */
export function loadLeaving({ fresh = false } = {}) {
  const context = getContext();
  if (!context.userId || !isCurrent(context)) return Promise.resolve({});
  if (leaving.account !== context.userId) leaving = { account: context.userId, at: 0, answer: {}, task: null, missing: false };
  const mine = leaving; // replaced when the user requests or cancels, so an older answer cannot undo that
  if (mine.task) return mine.task;
  if (mine.missing || (!fresh && Date.now() - mine.at < LEAVING_INTERVAL_MS)) return Promise.resolve(mine.answer);
  mine.task = (async () => {
    const before = mine.answer.me;
    try {
      mine.answer = await authedRequest(LEAVING_PATH, { method: "POST", body: {} }, context) || {};
    } catch (error) {
      mine.missing = isNotInstalled(error);
    }
    mine.at = Date.now();
    mine.task = null;
    if (mine === leaving && before !== mine.answer.me) notify();
    return mine.answer;
  })();
  return mine.task;
}

/** op: look, request or cancel. */
async function askDeletion(op, context) {
  const answer = await authedRequest(DELETION_PATH, { method: "POST", body: { op } }, context);
  if (answer?.gone) throw leaveDeletedAccount(context.userId);
  const known = leaving.account === context.userId ? leaving.answer : {};
  leaving = { account: context.userId, at: Date.now(), answer: { ...known, me: answer.due || undefined }, task: null, missing: false };
  return answer;
}

/** Opens the confirmation: when the account would go, and what goes with it. */
export async function openAccountDeletion() {
  const context = getContext();
  if (!context.userId || ui.deletion) return;
  const deletion = { busy: "loading", counts: null, agreed: false, error: "" };
  ui.deletion = deletion;
  setMessage("", "");
  notify();
  try {
    const counts = await askDeletion("look", context);
    if (ui.deletion !== deletion) return;
    // Requested on another device: the card says so instead.
    if (counts.due) ui.deletion = null;
    else Object.assign(deletion, { counts, busy: "" });
  } catch (error) {
    if (ui.deletion !== deletion) return;
    ui.deletion = null;
    setMessage("error", isUnanswered(error) ? "连不上云端，现在不能删除账号。请检查网络后再试。"
      : isNotInstalled(error) ? "云端还没有开放删除账号，请过一阵再试。" : "现在不能删除账号，请过一会儿再试。");
  }
  notify();
}

export function closeAccountDeletion() {
  if (!ui.deletion || ui.deletion.busy === "requesting") return;
  ui.deletion = null;
  notify();
}

export async function requestAccountDeletion() {
  const context = getContext();
  const { deletion } = ui;
  if (!context.userId || !deletion || deletion.busy) return;
  deletion.error = deletion.agreed ? "" : "请先勾选「我知道到期后无法恢复」。";
  if (!deletion.error) {
    deletion.busy = "requesting";
    notify();
    try {
      await askDeletion("request", context);
      if (ui.deletion === deletion) ui.deletion = null;
    } catch (error) {
      // Asking again is harmless: a request that did arrive keeps its day.
      Object.assign(deletion, { busy: "", error: isUnanswered(error) ? "没有收到云端的回答，不确定有没有申请上。请检查网络后再试一次。" : "没有申请成功，请过一会儿再试。" });
    }
  }
  notify();
}

export async function cancelAccountDeletion() {
  const context = getContext();
  if (!context.userId || ui.restoring) return;
  ui.restoring = true;
  setMessage("", "");
  notify();
  try {
    await askDeletion("cancel", context);
    if (isCurrent(context)) setMessage("info", "已撤销，账号会一直保留。");
  } catch (error) {
    if (isCurrent(context)) setMessage("error", isUnanswered(error) ? "没有收到云端的回答，还没有确认撤销。请检查网络后再试一次。" : "没有撤销成功，请过一会儿再试。");
  }
  ui.restoring = false;
  notify();
}

/** The games a deleted account left on this device: into this space, or deleted here too. */
export async function settleLeftoverGames(keep) {
  if (ui.settling) return;
  const place = userId(getSession()) ? "当前账号" : "游客空间";
  ui.settling = true;
  setMessage("", "");
  notify();
  try {
    if (keep) {
      const { added, left, failed } = await keepLeftoverGames();
      dataChanged ||= added > 0;
      const moved = added ? `已把 ${added} 局对局搬到${place}。` : "";
      if (failed) setMessage("error", `${moved}有对局没能搬过来，还在原处。请检查本机存储后再试一次。`);
      else if (left) setMessage("error", `${moved}有 ${left} 局读不出来，先留着。请刷新页面或更新应用后再试。`);
      else setMessage("info", moved || `这些对局${place}里都已经有了。`);
    } else {
      await dropLeftoverGames();
      setMessage("info", "已从这台设备上删除那个账号的对局。");
    }
  } catch (error) {
    console.warn("Could not settle the games of a deleted account", error);
    setMessage("error", "没有处理完，请刷新页面后再试一次。");
  }
  ui.settling = false;
  notify();
  if (keep) void syncNow();
}

/**
 * Whether the login card offers Google: asked once, when a page with the card is opened signed out. The listeners are
 * not told: they would redraw the card under an address being typed. The page adds the button (showGoogleLogin).
 */
export function checkGoogleLogin() {
  if (ui.google || !canUseGoogleLogin()) return googleCheck;
  googleCheck ??= request("/auth/v1/settings").then(
    (settings) => {
      ui.google = settings?.external?.google === true;
    },
    () => {
      googleCheck = null; // 没问到就先只有邮箱，下次打开再问
    },
  );
  return googleCheck;
}

// The user is back on this page, or still on it, without having been to Google.
function stopGoogleLogin(text = "") {
  if (ui.busy !== "google") return;
  authAttempt += 1;
  ui.busy = false;
  setMessage("info", text);
  notify();
}

export async function startGoogleLogin() {
  const context = getContext();
  if (context.userId || ui.busy) return;
  if (!flushNotesState()) {
    setMessage("error", "本机还有改动未保存。请处理存储提示后再登录。");
    notify();
    return;
  }
  const attempt = ++authAttempt;
  ui.busy = "google";
  setMessage("info", "正在打开 Google…");
  notify();
  try {
    const url = await prepareGoogleLogin(SUPABASE_URL);
    if (!authRequestIsCurrent(attempt, context)) return;
    window.location.assign(url);
    window.setTimeout(() => {
      if (attempt === authAttempt) stopGoogleLogin("Google 没有打开的话，可以再试一次，或用邮箱登录。");
    }, GOOGLE_OPEN_MS);
  } catch {
    if (!authRequestIsCurrent(attempt, context)) return;
    ui.busy = false;
    setMessage("error", "没能打开 Google 登录：浏览器没有让本站保存数据。请检查存储空间或权限，或用邮箱登录。");
    notify();
  }
}

// Back from Google (google-login.js): the code and the verifier kept on this device are exchanged for a login.
async function finishGoogleLogin({ code, verifier, denied }) {
  const context = getContext();
  if (context.userId) {
    setMessage("info", "这台设备已经登录着一个账号。要换账号，请先退出登录。");
    notify();
    return;
  }
  if (!code || !verifier) {
    setMessage("error", denied ? "已取消 Google 登录。可以再试一次，或用邮箱登录。" : "这次 Google 登录没有完成或已经过期，请重新登录。");
    notify();
    return;
  }
  const attempt = ++authAttempt;
  ui.busy = "google";
  setMessage("info", "正在登录…");
  notify();
  try {
    const data = await request("/auth/v1/token?grant_type=pkce", {
      method: "POST",
      body: { auth_code: code, code_verifier: verifier },
    });
    if (!authRequestIsCurrent(attempt, context)) return;
    if (!flushNotesState()) throw new CloudError("本机还有改动未保存。请处理存储提示后再登录。", { code: "unsaved" });
    storeSession(data);
    setMessage("info", "已登录，正在同步…");
  } catch (error) {
    if (!authRequestIsCurrent(attempt, context)) return;
    setMessage("error", error.code === "unsaved" ? error.message
      : ["network", "timeout"].includes(error.code) ? "连不上云端，没有登录成功。请检查网络后重新登录。"
        : "Google 登录没有成功，请重新登录，或用邮箱登录。");
  }
  ui.busy = false;
  notify();
}

// The email's link (instead of the code) lands on /notes#access_token=...&refresh_token=...
async function consumeAuthRedirect() {
  const google = takeGoogleReturn();
  if (google) return finishGoogleLogin(google);
  const hash = String(window.location.hash || "");
  if (!/[#&](access_token|error_description|error)=/.test(hash)) {
    return;
  }
  const params = new URLSearchParams(hash.slice(1));
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);

  if (params.get("error") || params.get("error_description")) {
    const expired = /expired|otp/i.test(`${params.get("error_code")} ${params.get("error_description")}`);
    setMessage("error", expired ? "登录链接已失效，请重新发送登录邮件。" : `登录失败：${params.get("error_description") || params.get("error")}`);
    notify();
    return;
  }

  const accessToken = params.get("access_token") || "";
  const context = getContext();
  const attempt = ++authAttempt;
  try {
    const user = await request("/auth/v1/user", { token: accessToken });
    if (!authRequestIsCurrent(attempt, context)) return;
    storeSession({
      access_token: accessToken,
      refresh_token: params.get("refresh_token") || "",
      expires_at: params.get("expires_at"),
      expires_in: params.get("expires_in"),
      user,
    });
    setMessage("info", "已登录，正在同步…");
  } catch (error) {
    if (!authRequestIsCurrent(attempt, context)) return;
    setMessage("error", `登录失败：${error.message}`);
  }
  notify();
}

// ---------------------------------------------------------------------------------------------------
// 同步

function quoteFilterValue(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

async function fetchRemoteRows(context) {
  const rows = [];
  for (let after = ""; ;) {
    const cursor = after ? "&game_id=gt." + encodeURIComponent(after) : "";
    const page = await authedRequest(
      TABLE_PATH + "?select=" + MANIFEST_FIELDS + "&order=game_id.asc&limit=" + LIST_PAGE_SIZE + cursor,
      {}, context,
    );
    if (!Array.isArray(page) || page.some((row) => typeof row?.game_id !== "string" || !row.game_id)) {
      throw new CloudError("云端清单无效。");
    }
    rows.push(...page);
    if (!page.length) return rows;
    const lastId = page.at(-1).game_id;
    if (lastId === after) throw new CloudError("云端清单分页无效。");
    after = lastId;
    // A project's row cap may be below LIST_PAGE_SIZE. Continue to the first empty page.
  }
}

async function fetchRemoteDetails(context, ids) {
  const details = new Map();
  for (let index = 0; index < ids.length; index += PULL_CHUNK_SIZE) {
    let remaining = ids.slice(index, index + PULL_CHUNK_SIZE);
    while (remaining.length) {
      const filter = encodeURIComponent("(" + remaining.map(quoteFilterValue).join(",") + ")");
      const rows = await authedRequest(TABLE_PATH + "?select=" + MANIFEST_FIELDS + ",data&game_id=in." + filter, {}, context);
      if (!Array.isArray(rows)) throw new CloudError("云端详情无效。");
      for (const row of rows) {
        if (remaining.includes(row?.game_id)) details.set(row.game_id, row);
      }
      const missing = remaining.filter((id) => !details.has(id));
      if (missing.length === remaining.length) break;
      remaining = missing;
    }
  }
  return details;
}

// The game keeps parts of row.data. A row can be read again, but then the game made from it before must be let go.
function readRemoteGame(row) {
  if (!compatibleRow(row) || !supportsNotesVersion(row.data) || !Array.isArray(row.data?.players)) return null;
  try {
    return normalizeGame({ ...row.data, id: row.game_id, updatedAt: row.client_updated_at }, 0, { share: true });
  } catch {
    return null;
  }
}

// The request that writes a game, as JSON. Made before the first wait: the game shares parts with the one the user
// goes on editing.
function remoteWrite(context, id, expected, game) {
  const fields = JSON.stringify({
    p_user_id: context.userId, p_game_id: id,
    p_schema_version: NOTES_SCHEMA_VERSION, p_expected_revision: expected,
    p_deleted: !game, p_client_updated_at: game ? getGameVersion(game) : new Date().toISOString(),
  });
  const data = game ? stringifyGame({ ...game, schemaVersion: NOTES_SCHEMA_VERSION }) : "null";
  return { expected, body: `${fields.slice(0, -1)},"p_data":${data}}` };
}

async function writeRemoteGame(context, { expected, body }) {
  // Handing a long game to fetch takes a while too. The request checks the account again.
  await yieldToPage();
  const revision = await authedRequest("/rest/v1/rpc/write_notes_game", { method: "POST", body }, context);
  if (revision !== (expected ?? 0) + 1) throw new CloudError("云端版本返回异常，请刷新。");
  return revision;
}

function describeSyncError(error) {
  if (error.status === 409) return "云端对局仍在其他设备上修改，请稍后重试。";
  if (error.status === 403) return "云端拒绝写入：登录账号不一致或应用版本过旧，请刷新页面后重新登录。";
  if (["network", "timeout", "local_save", "restore_unavailable", "open_game"].includes(error.code) || error.signedOut) {
    return error.message;
  }
  if (error.code === "PGRST202" || error.code === "42703") return "云端版本保护尚不可用，请升级后再同步。";
  if (error.code === "PGRST205" || error.code === "42P01" || error.status === 404) {
    return "云端还没有建好数据表（notes_games），请先在 Supabase 执行 supabase/migrations 里的 SQL。";
  }
  return "同步失败：" + error.message;
}

function localSaveError() {
  return new CloudError("本机写入失败。请先处理笔记的存储提示，再重新同步。", { code: "local_save" });
}

function flushLocal() {
  if (!flushNotesState()) throw localSaveError();
}

function persist(context, sync, { games = [], removeIds = [], clearDeletedIds = [] } = {}) {
  requireCurrent(context);
  applyingCloud = true;
  try {
    if (!commitNotesCloudChanges({ spaceToken: context.spaceToken, sync, games, removeIds, clearDeletedIds })) {
      throw localSaveError();
    }
    dataChanged ||= Boolean(games.length || removeIds.length);
  } finally {
    applyingCloud = false;
  }
}

function entry(record, id) {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

function putBase(sync, id, revision, digest) {
  Object.defineProperty(sync.bases, id, { value: { revision, digest }, enumerable: true, configurable: true, writable: true });
}

// The digest of a conflict's local copy. A conflict does not change once it is recorded.
const conflictDigests = new WeakMap();

function conflictDigest(conflict) {
  if (!conflictDigests.has(conflict)) conflictDigests.set(conflict, getGameDigest(conflict.local));
  return conflictDigests.get(conflict);
}

function makeConflict(local, localDigest, remote, revision, previous) {
  if (previous && previous.revision === revision && conflictDigest(previous) === localDigest) return previous;
  const conflict = { local: local ? structuredClone(storedVersion(local)) : null, remote, revision, copy: previous?.copy };
  conflictDigests.set(conflict, localDigest);
  return conflict;
}

function localGameState() {
  return {
    notes: ensureNotesState(),
    deleted: getNotesDeletedGameIds(),
    blocked: protectedGameIds(),
  };
}

function localGame(state, id) {
  return state.notes.games.find((game) => game.id === id) || null;
}

function localVersion(state, id) {
  const game = localGame(state, id);
  return game && storedVersion(game);
}

/**
 * Works out the digests of the local games (all, or the one with this id) in short steps, so that the decisions
 * after it, which must not be interrupted, find them ready. They check them against the games again and work out
 * what is missing on the spot: nothing here has to succeed for a sync to be right. Edits made meanwhile are not on
 * disk yet: before anything is decided for good, check the account and flushLocal() again.
 */
async function prepareLocalDigests(context, id) {
  const pause = createPace(() => requireCurrent(context));
  for (let attempt = 1; ; attempt += 1) {
    const { games, activeGameId } = ensureNotesState();
    // Only the game being played changes while this runs: it comes last, and only it is read again.
    const active = id === undefined || id === activeGameId ? games.find((game) => game.id === activeGameId) : null;
    if (attempt === 1) {
      for (const game of games) if (game !== active && (id === undefined || game.id === id)) await refreshGameDigest(game, pause);
    }
    if (active) await refreshGameDigest(active, pause);
    requireCurrent(context);
    if (attempt === DIGEST_ATTEMPTS || hasGameDigest(active)) return;
    await new Promise((resolve) => window.setTimeout(resolve, DIGEST_RETRY_MS));
    requireCurrent(context);
  }
}

/** The downloaded rows as { row, game, digest }: `game` is null when this version cannot read it. */
async function readDetails(context, rows) {
  const pause = createPace(() => requireCurrent(context));
  const details = new Map();
  const readable = [];
  for (const [id, row] of rows) {
    const game = row.data != null ? readRemoteGame(row) : null;
    await pause();
    details.set(id, { row, game, digest: game && !row.deleted ? await contentDigest(game, pause) : null });
    if (game && !row.deleted) readable.push(game);
  }
  // Those in conflict too: the cloud version may be chosen soon, and is in IndexedDB then.
  await stageCloudGames(readable, pause);
  return details;
}

function decideGame(id, localDigest, state, sync, row, remoteDigest) {
  const conflict = entry(sync.conflicts, id);
  if (conflict && row && row.revision >= conflict.revision) {
    // A pending choice remains pending until the two copies converge or the user chooses a side.
    if (row.deleted) return localDigest === null ? "match" : "conflict";
    if (remoteDigest === undefined) return "read";
    return localDigest === remoteDigest ? "match" : "conflict";
  }
  return planCloudGame({
    localDigest, row, remoteDigest,
    base: entry(sync.bases, id), locallyDeleted: state.deleted.has(id),
  });
}

// The cloud still has what this device last synced, so whatever the digest is, there is nothing to download: the game
// is the same, or it goes up, and then it is compared again right before that.
function onlyLocalMayDiffer(id, local, state, sync, row) {
  const base = entry(sync.bases, id);
  return Boolean(local && row && !row.deleted && base?.digest && base.revision === row.revision) &&
    !state.deleted.has(id) && !entry(sync.conflicts, id);
}

/** The ids of the rows whose body has to be downloaded. */
function neededDetails(rows, state, sync) {
  const local = new Map(state.notes.games.map((game) => [game.id, game]));
  return rows.filter((row) => {
    if (state.blocked.has(row.game_id) || !compatibleRow(row)) return false;
    if (row.deleted) return recoveryDeadline(row) > Date.now();
    if (onlyLocalMayDiffer(row.game_id, local.get(row.game_id), state, sync, row)) return false;
    const decision = decideGame(row.game_id, localGameDigest(local.get(row.game_id)), state, sync, row);
    return decision === "read" || decision === "pull" || decision === "conflict";
  }).map((row) => row.game_id);
}

function recoveryDeadline(row) {
  return row.deleted && toTime(row.updated_at) ? toTime(row.updated_at) + RETENTION_MS : 0;
}

function recoveryEntry(row, game) {
  const deadline = recoveryDeadline(row);
  return game && deadline > Date.now()
    ? { id: row.game_id, title: game.title, purgeAt: new Date(deadline).toISOString() }
    : null;
}

function openGameId(state) {
  return state.notes.ui?.screen === "game" ? state.notes.activeGameId : "";
}

function prepareChanges(rows, details, state, sync) {
  const blocked = state.blocked;
  const remote = new Map();
  const bodies = new Map(); // id → { game, digest }
  const recoverable = [];
  for (const listed of rows) {
    const id = listed.game_id;
    const detail = details.get(id);
    const row = detail && detail.row.revision >= listed.revision ? detail.row : listed;
    remote.set(id, row);
    if (!compatibleRow(row) || (detail && !compatibleRow(detail.row))) blocked.add(id);
    if (row === detail?.row && row.data != null) {
      if (detail.game) bodies.set(id, detail);
      else blocked.add(id);
    }
    const recovery = recoveryEntry(row, bodies.get(id)?.game);
    if (recovery && !blocked.has(id)) recoverable.push(recovery);
  }

  const localById = new Map(state.notes.games.map((game) => [game.id, game]));
  const ids = new Set([...remote.keys(), ...localById.keys()]);
  const changes = { games: [], removeIds: [], clearDeletedIds: [] };
  const writes = [];
  const protectedId = openGameId(state);
  let persistChanges = false;
  let needsFreshDetails = false;
  for (const id of ids) {
    if (blocked.has(id)) continue;
    const row = remote.get(id);
    const local = localById.get(id);
    const body = row?.deleted ? null : bodies.get(id);
    // Edited since its digest was worked out: left to the step before the upload, which finds out whether it differs.
    if (onlyLocalMayDiffer(id, local, state, sync, row) && !hasGameDigest(local)) {
      writes.push({ id, row });
      continue;
    }
    // A game that the cloud's version may replace, and the one being played, are compared down to the last detail.
    const full = id === state.notes.activeGameId || entry(sync.bases, id)?.revision !== row?.revision;
    const localDigest = localGameDigest(local, { full });
    const decision = decideGame(id, localDigest, state, sync, row, body?.digest);
    if (decision === "push" || decision === "delete") {
      writes.push({ id, row });
      continue;
    }
    if (decision === "skip" || (details.get(id) && !row?.deleted && !body)) {
      blocked.add(id);
      continue;
    }
    if (decision === "read" || (!row?.deleted && ["pull", "conflict"].includes(decision) && !body)) {
      needsFreshDetails = true;
      continue;
    }
    if (decision === "conflict") {
      const previous = entry(sync.conflicts, id);
      const next = makeConflict(local, localDigest, body?.game ?? null, row.revision, previous);
      if (next !== previous) {
        sync.conflicts = { ...sync.conflicts, [id]: next };
        persistChanges = true;
      }
      continue;
    }

    if (decision === "none") continue;
    if (id === protectedId && (decision === "pull" || decision === "remove")) continue;
    if (decision === "pull") changes.games.push(body.game);
    if (decision === "remove") changes.removeIds.push(id);
    if (state.deleted.has(id)) changes.clearDeletedIds.push(id);
    const digest = row.deleted ? null : decision === "pull" ? body.digest : localDigest;
    const base = entry(sync.bases, id);
    if (base?.revision !== row.revision || base.digest !== digest) {
      putBase(sync, id, row.revision, digest);
      persistChanges = true;
    }
    if (entry(sync.conflicts, id)) {
      delete sync.conflicts[id];
      persistChanges = true;
    }
  }
  return { changes, persistChanges, blocked, writes, recoverable, needsFreshDetails };
}

async function runSync(context) {
  flushLocal();
  const rows = await fetchRemoteRows(context);
  // An account keeps a row for every game it ever had. None at all, though there are games here: a new one, or a deleted one.
  if (!rows.length && (ensureNotesState().games.length || Object.keys(getSync().bases).length)) {
    const gone = await isAccountGone(context.userId);
    requireCurrent(context);
    if (gone) throw leaveDeletedAccount(context.userId);
  }
  await prepareLocalDigests(context);
  // Here and below: let the keys that wait go before a step that cannot be interrupted.
  await yieldToPage();
  // An edit made during the request or between the steps may still wait for its delayed save.
  requireCurrent(context);
  const needed = readGamesOnce(() => {
    flushLocal();
    return neededDetails(rows, localGameState(), getSync());
  });
  const bodies = await fetchRemoteDetails(context, needed);
  let details;
  let roles;
  do {
    // Reading a game drops the roles that the catalog does not know. With a catalog that was replaced meanwhile,
    // read the rows again: a role that only the new one knows would be gone here, and with the next upload everywhere.
    roles = app.roles;
    details = await readDetails(context, bodies);
    if (needed.length) await prepareLocalDigests(context);
    await yieldToPage();
  } while (roles !== app.roles);
  // Local edits and deletes may have happened during either request. Only this plan can be applied.
  requireCurrent(context);
  const plan = readGamesOnce(() => {
    flushLocal();
    const sync = getSync();
    const result = prepareChanges(rows, details, localGameState(), sync);
    if (result.persistChanges || result.changes.games.length || result.changes.removeIds.length ||
        result.changes.clearDeletedIds.length) {
      persist(context, sync, result.changes);
    }
    return result;
  });

  const justDeleted = [];
  for (const { id, row } of plan.writes) {
    requireCurrent(context);
    await prepareLocalDigests(context, id);
    await yieldToPage();
    requireCurrent(context);
    const write = readGamesOnce(() => {
      flushLocal();
      const state = localGameState();
      if (state.blocked.has(id)) return null;
      const before = getSync();
      const local = localGame(state, id);
      const digest = localGameDigest(local, { full: true });
      const decision = decideGame(id, digest, state, before, row);
      if (decision !== "push" && decision !== "delete") return null;
      // Confirm the exact outgoing data is on disk before sending an independently committed write.
      persist(context, before);
      const outgoing = decision === "push" ? storedVersion(local) : null;
      return { digest, deleted: !outgoing, request: remoteWrite(context, id, row?.revision ?? null, outgoing) };
    });
    if (!write) continue;
    const revision = await writeRemoteGame(context, write.request);
    requireCurrent(context);
    readGamesOnce(() => {
      flushLocal();
      const after = getSync();
      putBase(after, id, revision, write.digest);
      delete after.conflicts[id];
      persist(context, after, { clearDeletedIds: write.deleted ? [id] : [] });
    });
    if (write.deleted) justDeleted.push(id);
  }

  if (plan.needsFreshDetails) throw changedSinceChoice();
  for (const row of (await fetchRemoteDetails(context, justDeleted)).values()) {
    const recovery = recoveryEntry(row, readRemoteGame(row));
    if (recovery) plan.recoverable.push(recovery);
  }

  requireCurrent(context);
  try {
    // A no-op sync should not invalidate another tab's copy of this account's games.
    window.localStorage.setItem(lastSyncKey(context.userId), new Date().toISOString());
  } catch (error) {
    console.warn("Could not record the last cloud sync time", error);
  }
  ui.recoverable = plan.recoverable;
  return { changed: Boolean(plan.changes.games.length || plan.changes.removeIds.length), skipped: plan.blocked.size };
}

function markSyncFailure(error, context) {
  if (!isCurrent(context)) return;
  ui.status = window.navigator?.onLine === false ? "offline" : "error";
  ui.error = describeSyncError(error);
}

export function syncNow() {
  const context = getContext();
  const unchanged = { changed: false };
  if (!context.userId || !isCurrent(context)) return Promise.resolve(unchanged);
  window.clearTimeout(pushTimer);
  pushTimer = null;
  if (syncTask) {
    syncTask.again = true;
    return syncTask.promise;
  }
  if (actionTask) return actionTask.promise.then(() => unchanged);
  if (window.navigator?.onLine === false) {
    ui.status = "offline";
    ui.error = "";
    notify();
    return Promise.resolve(unchanged);
  }

  const task = { again: false, promise: null };
  syncTask = task;
  ui.status = "syncing";
  ui.error = "";
  task.promise = (async () => {
    let result = unchanged;
    try {
      do {
        task.again = false;
        for (let attempt = 1; ; attempt += 1) {
          try {
            const pass = await runSync(context);
            result = { changed: result.changed || pass.changed, skipped: pass.skipped };
            break;
          } catch (error) {
            if (error.status !== 409 || attempt === MAX_SYNC_ATTEMPTS) throw error;
            requireCurrent(context);
          }
        }
      } while (task.again && isCurrent(context));
      if (isCurrent(context)) {
        ui.status = "idle";
        ui.skipped = result.skipped;
        if (ui.message?.text === "已登录，正在同步…") setMessage("", "");
        forgetDeletedAccount(context.userId);
        void loadLeaving();
      }
    } catch (error) {
      markSyncFailure(error, context);
    } finally {
      if (syncTask === task) {
        syncTask = null;
        notify();
      }
    }
    return result;
  })();
  notify();
  return task.promise;
}

function schedulePush() {
  if (applyingCloud || !getSession()) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    void syncNow();
  }, PUSH_DELAY_MS);
}

function syncOnResume() {
  const current = getSession();
  if (!current || syncTask) return;
  const last = toTime(lastSyncTime(userId(current)));
  if (ui.status !== "offline" && Date.now() - last < RESUME_SYNC_INTERVAL_MS) return;
  void syncNow();
}

function handleAuthStorage(event) {
  if (event.key !== null && event.key !== cloudStorageKey) return;
  if (adoptSession(readSession())) {
    notify();
    void syncNow();
  }
}

function importIntoCurrentSpace(source, importGames) {
  const context = getContext();
  if (!isCurrent(context)) return false;
  const success = resolveNotesImport(source, importGames);
  if (success && importGames) dataChanged = true;
  setMessage(success ? "info" : "error", success
    ? (importGames ? "对局已保存到当前空间。" : "游客对局已留在游客空间。")
    : "无法保存导入选择，请检查本机存储后重试。");
  notify();
  if (success && importGames) void syncNow();
  return success;
}

export function decideGuestImport(importGames) {
  return Boolean(getSession()) && importIntoCurrentSpace("guest", importGames === true);
}

export function claimUnownedGames() {
  return importIntoCurrentSpace("pending", true);
}

function cloudAction(operation) {
  const context = getContext();
  if (!context.userId || actionTask) return Promise.resolve(false);
  const pendingSync = syncTask?.promise;
  const task = { promise: null };
  actionTask = task;
  task.promise = (async () => {
    let refresh = false;
    try {
      await pendingSync;
      requireCurrent(context);
      ui.status = "syncing";
      ui.error = "";
      setMessage("", "");
      notify();
      await operation(context);
      requireCurrent(context);
      ui.status = "idle";
      refresh = true;
      return true;
    } catch (error) {
      if (isCurrent(context)) {
        markSyncFailure(error, context);
        setMessage("error", error.status === 409 ? "对局在处理期间有更新，请查看最新冲突后再选择。" : describeSyncError(error));
        refresh = error.status === 409;
      }
      return false;
    } finally {
      if (actionTask === task) {
        actionTask = null;
        notify();
        if (refresh) void syncNow();
      }
    }
  })();
  return task.promise;
}

function changedSinceChoice() {
  return new CloudError("对局已变化。", { status: 409 });
}

export function resolveCloudConflict(id, choice) {
  if (!["local", "cloud", "both"].includes(choice)) return Promise.resolve(false);
  const selected = entry(getSync().conflicts, id);
  if (!selected) return Promise.resolve(false);

  return cloudAction(async (context) => {
    const row = (await fetchRemoteDetails(context, [id])).get(id);
    if (!row || !compatibleRow(row) || row.revision !== selected.revision) throw changedSinceChoice();
    const remote = row.deleted ? null : readRemoteGame(row);
    if (!row.deleted && !remote) throw changedSinceChoice();
    flushLocal();
    const state = localGameState();
    if (openGameId(state) === id) throw new CloudError("请返回对局列表后再处理这局的冲突。", { code: "open_game" });
    const current = localVersion(state, id);
    const currentDigest = getGameDigest(current);
    if (state.blocked.has(id) || currentDigest !== getGameDigest(selected.local)) throw changedSinceChoice();

    const keepBoth = choice === "both";
    const chosen = choice === "local" ? current : remote;
    const original = keepBoth && (!current || !remote) ? null : chosen;
    const archived = keepBoth ? current || remote : null;
    let copy = null;
    const sync = getSync();
    const latest = entry(sync.conflicts, id);
    if (!latest || latest.revision !== selected.revision) throw changedSinceChoice();
    if (archived) {
      const digest = getGameDigest(archived);
      if (latest.copy?.digest !== digest || !localVersion(state, latest.copy.id)) {
        copy = { ...archived, id: createId("game"), title: archived.title + "（冲突副本）" };
        copyStoryShield(id, copy.id);
        sync.conflicts = { ...sync.conflicts, [id]: { ...latest, copy: { id: copy.id, digest } } };
      }
    }

    let revision = row.revision;
    const digest = getGameDigest(original);
    if (digest !== getGameDigest(remote)) {
      // Persist the copy before any remote overwrite. Keep its id if a competing write wins.
      persist(context, sync, copy ? { games: [copy] } : {});
      copy = null;
      revision = await writeRemoteGame(context, remoteWrite(context, id, row.revision, original));
      flushLocal();
    }
    const after = getSync();
    putBase(after, id, revision, digest);
    delete after.conflicts[id];
    const currentAfterWrite = localVersion(localGameState(), id);
    const editedDuringWrite = getGameDigest(currentAfterWrite) !== currentDigest;
    persist(context, after, {
      games: [copy, !editedDuringWrite && original && digest !== currentDigest ? original : null].filter(Boolean),
      removeIds: !editedDuringWrite && !original && current ? [id] : [],
      clearDeletedIds: editedDuringWrite ? [] : [id],
    });
  });
}

export function restoreCloudGame(id) {
  return cloudAction(async (context) => {
    const row = (await fetchRemoteDetails(context, [id])).get(id);
    const game = row && readRemoteGame(row);
    if (!game || recoveryDeadline(row) <= Date.now()) {
      throw new CloudError("这局已超过恢复期限，或已在其他设备上恢复。", { code: "restore_unavailable" });
    }
    flushLocal();
    const state = localGameState();
    if (state.blocked.has(id) || localVersion(state, id) || entry(getSync().conflicts, id)) {
      throw changedSinceChoice();
    }
    persist(context, getSync());
    const revision = await writeRemoteGame(context, remoteWrite(context, id, row.revision, game));
    flushLocal();
    const after = getSync();
    putBase(after, id, revision, getGameDigest(game));
    const latest = localGameState();
    const changed = localVersion(latest, id) || latest.deleted.has(id) !== state.deleted.has(id);
    persist(context, after, changed ? {} : { games: [game], clearDeletedIds: [id] });
  });
}

// Once per page: picks up a login link, listens for saves, and syncs.
export function initCloudSync() {
  if (initialized) return;
  initialized = true;
  getSession();
  const tidyAccounts = () => checkSignedOutAccounts().catch((error) => console.warn("Could not clear a deleted account", error));
  tidyDeletedAccounts().catch((error) => console.warn("Could not clear a deleted account", error)).then(tidyAccounts);
  onNotesSaved(schedulePush);
  window.addEventListener?.("online", () => void syncNow());
  window.addEventListener?.("offline", () => {
    if (!getSession()) return;
    ui.status = "offline";
    ui.error = "";
    notify();
  });
  window.addEventListener?.("storage", handleAuthStorage);
  // The browser's back button on Google's page brings this one back as it was left.
  window.addEventListener?.("pageshow", (event) => {
    if (!event.persisted) return;
    stopGoogleLogin();
    handleAuthStorage({ key: null }); // the login may have been finished in another page meanwhile
  });
  document.addEventListener?.("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    syncOnResume();
    void tidyAccounts(); // an installed app may stay open for weeks
  });
  void consumeAuthRedirect().then(() => {
    if (getSession()) void syncNow();
  });
}

// For tests.
export function resetCloudSyncForTests() {
  session = undefined;
  initialized = false;
  syncTask = null;
  actionTask = null;
  refreshTask = null;
  googleCheck = null;
  authAttempt += 1;
  window.clearTimeout(pushTimer);
  pushTimer = null;
  applyingCloud = false;
  dataChanged = false;
  checkingAccounts = false;
  accountsCheckedAt = 0;
  listeners.clear();
  Object.assign(ui, { step: "email", email: "", code: "", busy: false, google: false, message: null, status: "idle", error: "", skipped: 0, recoverable: [],
    deletion: null, settling: false });
}
