// 云同步：邮箱验证码登录（Supabase Auth）+ 把对局同步到 Supabase 表 public.notes_games。
//
// 只用 fetch 调 Supabase 的 REST 接口（/auth/v1、/rest/v1），不引入 supabase-js（前端没有打包工具，
// CSP 也不允许外部脚本）。本地 localStorage 仍是主存储：没登录、断网或云端出错时，对局照常保存在本机，
// 下次同步时再合并。合并规则见 notes-cloud-merge.js。
//
// 登录信息存在 localStorage 的 botc-notes-cloud-v1（和旧版页面共用：刷新令牌只能用一次，两边要看到同一份）；
// 同步基线存在 botc-notes-cloud-base-v2，只属于读写新键 botc-game-notes-v2 的页面。旧版页面的基线描述的是
// 旧键里的对局，混用会让一边把另一边新建的对局当成"本地已删除"去写墓碑。

import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../cloud-config.js";
import { NOTES_SCHEMA_VERSION, supportsNotesVersion } from "./notes-backup.js";
import { protectedGameIds, applyCloudChanges, ensureNotesState, flushNotesState, onNotesSaved } from "../notes-state.js";
import { getGameVersion, isNewerFormatRow, planCloudSync, toTime } from "./notes-cloud-merge.js";

export const cloudStorageKey = "botc-notes-cloud-v1";
export const cloudBaseStorageKey = "botc-notes-cloud-base-v2";
const TABLE_PATH = "/rest/v1/notes_games";
const PUSH_DELAY_MS = 4000;
const REQUEST_TIMEOUT_MS = 20000;
// Coming back to the page (visibilitychange / online) syncs at most this often.
const RESUME_SYNC_INTERVAL_MS = 30000;
const PULL_CHUNK_SIZE = 20;
// The list is read in pages (PostgREST caps a response at its max-rows, 1000 on Supabase by default). A short
// page ends the list, so this must not be larger than the project's max-rows.
const LIST_PAGE_SIZE = 500;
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
  busy: false,
  // { tone: "info" | "error", text }
  message: null,
  status: "idle", // idle | syncing | error
  error: "",
  // Games the last sync left alone (saved by a newer version of the app, or unreadable here).
  skipped: 0,
};

let stored = null;
let initialized = false;
let syncPromise = null;
let syncAgain = false;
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

function createEmptyStored() {
  return { session: null, syncedVersions: {}, lastSyncedAt: "" };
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

function readBase(value) {
  return {
    syncedVersions:
      value?.syncedVersions && typeof value.syncedVersions === "object" && !Array.isArray(value.syncedVersions)
        ? value.syncedVersions
        : {},
    lastSyncedAt: typeof value?.lastSyncedAt === "string" ? value.lastSyncedAt : "",
  };
}

function readStored() {
  const shared = readJson(cloudStorageKey);
  const session = isValidSession(shared?.session) ? shared.session : null;
  const userId = session?.user?.id || "";
  const own = readJson(cloudBaseStorageKey);
  let base;
  if (!own) {
    // First run of this version: start from the base the older page kept, but only for games this page has.
    // That base keeps changing while an older page is open; a game it created after the copy is not here,
    // and keeping its entry would make it look deleted here. Dropping an entry only means pulling the game.
    // Written straight away, so this happens once even if the first sync fails.
    const inherited = readBase(shared);
    const localIds = new Set(ensureNotesState().games.map((game) => game.id));
    base = {
      syncedVersions: Object.fromEntries(
        Object.entries(inherited.syncedVersions).filter(([id]) => localIds.has(id)),
      ),
      lastSyncedAt: inherited.lastSyncedAt,
    };
    try {
      window.localStorage.setItem(cloudBaseStorageKey, JSON.stringify({ userId, ...base }));
    } catch (error) {
      console.warn("Could not save the cloud sync settings", error);
    }
  } else if ((own.userId || "") === userId) {
    base = readBase(own);
  } else {
    // Another account signed in on another page since: this base says nothing about it.
    base = readBase(null);
  }
  return { session, ...base };
}

function getStored() {
  if (!stored) {
    stored = readStored();
  }
  return stored;
}

function writeStored() {
  const { session, syncedVersions, lastSyncedAt } = getStored();
  try {
    // The shared key keeps whatever base an older page stored there, unless the account changed.
    const shared = readJson(cloudStorageKey);
    const sameUser = (shared?.session?.user?.id || "") === (session?.user?.id || "");
    const legacyBase = sameUser ? readBase(shared) : readBase(null);
    window.localStorage.setItem(cloudStorageKey, JSON.stringify({ session, ...legacyBase }));
    window.localStorage.setItem(
      cloudBaseStorageKey,
      JSON.stringify({ userId: session?.user?.id || "", syncedVersions, lastSyncedAt }),
    );
  } catch (error) {
    console.warn("Could not save the cloud sync settings", error);
  }
}

function isValidSession(session) {
  return Boolean(
    session &&
      typeof session.access_token === "string" &&
      typeof session.refresh_token === "string" &&
      session.user &&
      typeof session.user.id === "string",
  );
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
  const { session, lastSyncedAt } = getStored();
  // email / code are what is typed in the login form; accountEmail is who is signed in.
  return {
    ...ui,
    configured: Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY),
    signedIn: Boolean(session),
    accountEmail: session?.user?.email || "",
    lastSyncedAt,
  };
}

export function setCloudDraft(field, value) {
  if (field === "email" || field === "code") {
    ui[field] = String(value || "");
  }
}

function setMessage(tone, text) {
  ui.message = text ? { tone, text } : null;
}

// ---------------------------------------------------------------------------------------------------
// HTTP（对局分享 notes-share.js 也用这两个：cloudRequest 只带 apikey，authedCloudRequest 带登录令牌并会刷新）

// maxBytes: a response longer than this (characters of its text) is refused with code "too_large".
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
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller?.signal,
      cache: "no-store",
    });
  } catch (error) {
    throw new CloudError("连不上云端，可能是网络断开了。对局仍保存在本机。", { code: "network" });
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
  if (!data?.access_token || !data?.refresh_token || !data?.user?.id) {
    throw new CloudError("登录返回的数据不完整。");
  }
  const expiresAt = Number(data.expires_at) || Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600);
  const previousUserId = getStored().session?.user?.id || "";
  if (previousUserId !== data.user.id) {
    // Another account: what was synced with the last one says nothing about this one.
    getStored().syncedVersions = {};
    getStored().lastSyncedAt = "";
  }
  getStored().session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: expiresAt,
    user: { id: data.user.id, email: data.user.email || "" },
  };
  writeStored();
}

function clearSession() {
  stored = { ...createEmptyStored() };
  writeStored();
}

async function refreshSession() {
  // Another tab may have refreshed it already (refresh tokens are single-use).
  const latest = readStored();
  const current = getStored().session;
  if (latest.session && latest.session.refresh_token !== current?.refresh_token) {
    stored = latest;
    if (latest.session.expires_at - 60 > Date.now() / 1000) {
      return latest.session.access_token;
    }
  }

  const session = getStored().session;
  if (!session) {
    throw new CloudError("请先登录。", { signedOut: true });
  }
  try {
    const data = await request("/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      body: { refresh_token: session.refresh_token },
    });
    storeSession(data);
    return getStored().session.access_token;
  } catch (error) {
    if (error.code === "network") {
      throw error;
    }
    clearSession();
    throw new CloudError("登录已过期，请重新登录。", { signedOut: true });
  }
}

async function getAccessToken() {
  const session = getStored().session;
  if (!session) {
    throw new CloudError("请先登录。", { signedOut: true });
  }
  if (session.expires_at - 60 > Date.now() / 1000) {
    return session.access_token;
  }
  return refreshSession();
}

async function authedRequest(path, options = {}) {
  const token = await getAccessToken();
  try {
    return await request(path, { ...options, token });
  } catch (error) {
    if (error.status !== 401) {
      throw error;
    }
  }
  const freshToken = await refreshSession();
  return request(path, { ...options, token: freshToken });
}

export { request as cloudRequest, authedRequest as authedCloudRequest };

// ---------------------------------------------------------------------------------------------------
// 登录 / 退出

export async function requestEmailCode(email = ui.email) {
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
    ui.step = "code";
    ui.code = "";
    setMessage(
      "info",
      `登录邮件已发送到 ${address}（也看看垃圾邮件）。在这台设备上点邮件里的链接即可登录；邮件里有数字验证码的话，也可以填在下面。`,
    );
    return true;
  } catch (error) {
    setMessage("error", describeAuthError(error, "send"));
    return false;
  } finally {
    ui.busy = false;
    notify();
  }
}

export async function verifyEmailCode(code = ui.code) {
  const token = String(code || "").replace(/\s+/g, "");
  ui.code = token;
  if (!/^\d{6,10}$/.test(token)) {
    setMessage("error", "请输入邮件里的数字验证码。");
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
    storeSession(data);
    ui.step = "email";
    ui.code = "";
    setMessage("info", "已登录，正在同步…");
  } catch (error) {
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
  ui.step = "email";
  ui.code = "";
  setMessage("", "");
  notify();
}

export async function signOut() {
  const session = getStored().session;
  window.clearTimeout(pushTimer);
  pushTimer = null;
  clearSession();
  ui.status = "idle";
  ui.error = "";
  ui.skipped = 0;
  ui.step = "email";
  setMessage("info", "已退出登录。本机的对局都还在。");
  notify();
  if (session) {
    try {
      await request("/auth/v1/logout?scope=local", { method: "POST", token: session.access_token });
    } catch {
      // The tokens are gone here either way.
    }
  }
}

// The email's link (instead of the code) lands on /notes#access_token=...&refresh_token=...
async function consumeAuthRedirect() {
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
  try {
    const user = await request("/auth/v1/user", { token: accessToken });
    storeSession({
      access_token: accessToken,
      refresh_token: params.get("refresh_token") || "",
      expires_at: params.get("expires_at"),
      expires_in: params.get("expires_in"),
      user,
    });
    setMessage("info", "已登录，正在同步…");
  } catch (error) {
    setMessage("error", `登录失败：${error.message}`);
  }
  notify();
}

// ---------------------------------------------------------------------------------------------------
// 同步

function quoteFilterValue(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

async function fetchRemoteRows() {
  const all = [];
  for (let offset = 0; ; offset += LIST_PAGE_SIZE) {
    const rows = await authedRequest(
      `${TABLE_PATH}?select=game_id,deleted,client_updated_at,schema_version,revision,updated_at` +
        `&order=game_id.asc&limit=${LIST_PAGE_SIZE}&offset=${offset}`,
    );
    if (!Array.isArray(rows)) throw new CloudError("云端清单无效。");
    all.push(...rows);
    if (rows.length < LIST_PAGE_SIZE) {
      return all;
    }
  }
}

async function fetchRemoteGames(ids, manifest, blocked) {
  const games = [];
  for (let index = 0; index < ids.length; index += PULL_CHUNK_SIZE) {
    const chunk = ids.slice(index, index + PULL_CHUNK_SIZE);
    const filter = encodeURIComponent(`(${chunk.map(quoteFilterValue).join(",")})`);
    const rows = await authedRequest(
      `${TABLE_PATH}?select=game_id,data,deleted,client_updated_at,schema_version,revision,updated_at&game_id=in.${filter}`,
    );
    if (!Array.isArray(rows)) throw new CloudError("云端详情无效。");
    for (const id of chunk) if (!rows.some((row) => row.game_id === id)) blocked.add(id);
    rows.forEach((row) => {
      if (!chunk.includes(row.game_id)) return;
      if (!compatibleRow(row) || row.revision !== manifest.get(row.game_id)?.revision ||
          row.deleted || !supportsNotesVersion(row.data) || !Array.isArray(row.data?.players)) {
        blocked.add(row.game_id);
      } else {
        games.push({ ...row.data, id: row.game_id, updatedAt: row.client_updated_at });
      }
    });
  }
  return games;
}

async function writeRows(rows, manifest) {
  for (const row of rows) {
    const expected = manifest.get(row.game_id)?.revision ?? null;
    if (getStored().session?.user?.id !== row.user_id) throw new CloudError("账号已切换");
    const revision = await authedRequest("/rest/v1/rpc/write_notes_game", {
      method: "POST",
      body: {
        p_user_id: row.user_id, p_game_id: row.game_id,
        p_schema_version: NOTES_SCHEMA_VERSION, p_expected_revision: expected,
        p_deleted: row.deleted, p_client_updated_at: row.client_updated_at,
        p_data: row.deleted ? null : { ...row.data, schemaVersion: NOTES_SCHEMA_VERSION },
      },
    });
    if (revision !== (expected ?? 0) + 1) throw new CloudError("云端版本返回异常，请刷新。");
  }
}

function describeSyncError(error) {
  if (error.status === 409) return "云端对局刚被别的设备改过，请稍后再同步。";
  if (error.status === 403) return "云端拒绝写入：登录账号不一致或应用版本过旧，请刷新页面后重新登录。";
  if (error.code === "network") {
    return error.message;
  }
  if (error.code === "PGRST202" || error.code === "42703") return "云端版本保护尚不可用，请升级后再同步。";
  if (error.code === "PGRST205" || error.code === "42P01" || error.status === 404) {
    return "云端还没有建好数据表（notes_games），请先在 Supabase 执行 supabase/migrations 里的 SQL。";
  }
  if (error.signedOut) {
    return error.message;
  }
  return `同步失败：${error.message}`;
}

// The game shown on the 对局 screen is not replaced or removed under the user's hands: it waits until
// they leave it (the next sync after that picks it up).
function getProtectedGameId(notes) {
  return notes.ui?.screen === "game" ? notes.activeGameId : "";
}

async function runSync() {
  flushNotesState();
  const notes = ensureNotesState();
  const userId = getStored().session?.user?.id;
  if (!userId) {
    return { changed: false };
  }

  const blocked = protectedGameIds();
  const manifest = await fetchRemoteRows();
  if (getStored().session?.user?.id !== userId) throw new CloudError("账号已切换");
  for (const row of manifest) if (!compatibleRow(row)) blocked.add(row.game_id);
  for (const game of notes.games) if (!supportsNotesVersion(game)) blocked.add(game.id);
  const now = new Date().toISOString();
  const previousBase = { ...getStored().syncedVersions };
  const plan = planCloudSync({
    localGames: notes.games,
    remoteRows: manifest,
    syncedVersions: previousBase,
    now,
    supportedVersion: NOTES_SCHEMA_VERSION,
    blockedIds: blocked,
  });
  plan.skipped.forEach((id) => blocked.add(id));
  const remoteById = new Map(manifest.filter((row) => !blocked.has(row.game_id)).map((row) => [row.game_id, row]));

  const protectedId = getProtectedGameId(notes);
  const pullIds = plan.pull.filter((id) => id !== protectedId);
  const removeIds = plan.removeLocal.filter((id) => id !== protectedId);

  // Each RPC commits independently. A failed pass must not advance the local baseline.
  const pushed = {};
  const pushRows = [];
  plan.push.forEach((id) => {
    const game = notes.games.find((item) => item.id === id);
    if (!game) {
      return;
    }
    const version = getGameVersion(game);
    pushed[id] = version;
    pushRows.push({ user_id: userId, game_id: id, data: game, deleted: false, client_updated_at: version });
  });
  plan.pushDeletes.forEach((row) => {
    pushRows.push({ user_id: userId, game_id: row.game_id, data: null, deleted: true, client_updated_at: row.client_updated_at });
  });
  await writeRows(pushRows, remoteById);

  const pulledGames = pullIds.length ? await fetchRemoteGames(pullIds, remoteById, blocked) : [];
  if (getStored().session?.user?.id !== userId) throw new CloudError("账号已切换");
  protectedGameIds();

  // The user may have edited while the requests ran: only take what is still newer than the local copy.
  const current = ensureNotesState();
  const localVersion = (id) => {
    const game = current.games.find((item) => item.id === id);
    return game ? toTime(getGameVersion(game)) : null;
  };
  const gamesToApply = pulledGames.filter((game) => {
    const local = localVersion(game.id);
    return local === null || toTime(game.updatedAt) > local;
  });
  const idsToRemove = removeIds.filter((id) => {
    const local = localVersion(id);
    return local !== null && local <= toTime(remoteById.get(id)?.client_updated_at);
  });

  applyingCloud = true;
  let changed = false;
  try {
    changed = applyCloudChanges({ games: gamesToApply, removeIds: idsToRemove });
    dataChanged = dataChanged || changed;
  } finally {
    applyingCloud = false;
  }

  // The new base: every game both sides now agree on, at the version they agree on.
  const base = { ...plan.inSync, ...pushed };
  gamesToApply.forEach((game) => {
    base[game.id] = new Date(toTime(game.updatedAt)).toISOString();
  });
  // Games left as they were (the open game, or edited meanwhile) keep their old base.
  [...plan.pull, ...plan.removeLocal].forEach((id) => {
    if (!(id in base) && previousBase[id] && !idsToRemove.includes(id)) {
      base[id] = previousBase[id];
    }
  });
  protectedGameIds();
  for (const id of blocked) if (previousBase[id]) base[id] = previousBase[id];
  getStored().syncedVersions = base;
  getStored().lastSyncedAt = new Date().toISOString();
  writeStored();
  return { changed, skipped: blocked.size };
}

export function syncNow() {
  if (!getStored().session) {
    return Promise.resolve({ changed: false });
  }
  window.clearTimeout(pushTimer);
  pushTimer = null;
  if (syncPromise) {
    syncAgain = true;
    return syncPromise;
  }

  ui.status = "syncing";
  ui.error = "";
  notify();
  syncPromise = (async () => {
    let result = { changed: false };
    try {
      do {
        syncAgain = false;
        const pass = await runSync();
        result = { changed: result.changed || pass.changed, skipped: pass.skipped || 0 };
      } while (syncAgain && getStored().session);
      ui.status = "idle";
      ui.skipped = result.skipped || 0;
      if (ui.message?.text === "已登录，正在同步…") {
        setMessage("", "");
      }
    } catch (error) {
      console.warn("Cloud sync failed", error);
      ui.status = "error";
      ui.error = describeSyncError(error);
      if (error.signedOut) {
        ui.status = "idle";
        setMessage("error", error.message);
      }
    } finally {
      syncPromise = null;
    }
    notify();
    return result;
  })();
  return syncPromise;
}

function schedulePush() {
  if (applyingCloud || !getStored().session) {
    return;
  }
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    void syncNow();
  }, PUSH_DELAY_MS);
}

function syncOnResume() {
  if (!getStored().session || syncPromise) {
    return;
  }
  const last = toTime(getStored().lastSyncedAt);
  if (Date.now() - last < RESUME_SYNC_INTERVAL_MS) {
    return;
  }
  void syncNow();
}

// Once per page: picks up a login link, listens for saves, and syncs.
export function initCloudSync() {
  if (initialized) {
    return;
  }
  initialized = true;
  onNotesSaved(schedulePush);
  window.addEventListener?.("online", syncOnResume);
  document.addEventListener?.("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncOnResume();
    }
  });
  void consumeAuthRedirect().then(() => {
    if (getStored().session) {
      void syncNow();
    }
  });
}

// For tests.
export function resetCloudSyncForTests() {
  stored = null;
  initialized = false;
  syncPromise = null;
  syncAgain = false;
  window.clearTimeout(pushTimer);
  pushTimer = null;
  applyingCloud = false;
  dataChanged = false;
  listeners.clear();
  Object.assign(ui, { step: "email", email: "", code: "", busy: false, message: null, status: "idle", error: "", skipped: 0 });
}
