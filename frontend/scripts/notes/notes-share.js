import { publishTruth, readTruth } from "./notes-share-truth.js";
import { state } from "../state.js";
import { publicPhase } from "./notes-replay.js";
// 对局分享：登录云同步的人把一局对局存成云端快照（Supabase 表 public.notes_shares，只能经
// create_notes_share / get_notes_share 两个函数访问，见 supabase/migrations/*_notes_shares.sql），
// 得到链接 <站点>/notes?share=<令牌>。收到链接的人不用登录：先预览，确认后才存到本机（notes-state.js 的
// importSharedGame）。分享的是快照，之后的修改要重新分享；链接 30 天后失效。
//
// 这里是网络和状态；面板和预览页在 notes-share-render.js，按钮在 notes-share-actions.js。

import { ensureNotesState, getNotesSpaceToken, onNotesSpaceChange, readSharedGame } from "../notes-state.js";
import { createGameBackupEnvelope } from "./notes-backup.js";
import { authedCloudRequest, cloudRequest, getCloudState } from "./notes-cloud.js";
import { isWeChat } from "../wechat.js";

export const SHARE_TTL_DAYS = 30;
// What a share may hold (JSON characters). The table refuses more than ~4 MB (pg_column_size).
export const SHARE_MAX_CHARS = 3500000;
// A share read back is refused past this many characters, before it is parsed.
const SHARE_READ_MAX_CHARS = 8000000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

const CREATE_PATH = "/rest/v1/rpc/create_notes_share";
const READ_PATH = "/rest/v1/rpc/get_notes_share";

// The 分享 panel. status: closed | idle | creating | ready | error
let outgoing = createClosedOutgoing();
// Links made in this page session, by game id: { version, url, expiresAt }. Opening the panel again for an
// unchanged game shows the same link instead of making another one.
const linkCache = new Map();

// The shared game opened through ?share=. status: idle | loading | ready | error
let incoming = createIdleIncoming();

const listeners = new Set();

function createClosedOutgoing() {
  return { scope: "public", status: "closed", gameId: "", url: "", expiresAt: "", error: "", notice: "" };
}

function createIdleIncoming() {
  return { status: "idle", token: "", payload: null, game: null, createdAt: "", expiresAt: "", error: "", retryable: false };
}

// kind: "outgoing" (the panel) or "incoming" (the ?share= page).
function notify(kind) {
  listeners.forEach((listener) => {
    try {
      listener(kind);
    } catch (error) {
      console.warn("Share listener failed", error);
    }
  });
}

export function onShareChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isShareToken(value) {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export function getShareUrl(token) {
  return `${window.location.origin}/notes?share=${encodeURIComponent(token)}`;
}

/** Link and file sharing use the same public projection. Backup export is separate. */
export function createSharePayload({ checklist, ...game }, scope = "public") {
  if (scope === "truth") return publishTruth(game);
  if (scope === "full") {
    const { favorite, ...backup } = game;
    return { ...createGameBackupEnvelope(structuredClone(backup)), scope };
  }
  return { ...createGameBackupEnvelope(publicPhase(game, state.roles)), scope:"public" };
}

export async function listShares() {
  const rows = await authedCloudRequest("/rest/v1/rpc/list_notes_shares", { method:"POST", body:{} });
  return rows.filter(row => isShareToken(row.token));
}

export async function revokeShare(token) {
  const space = getNotesSpaceToken();
  await authedCloudRequest("/rest/v1/rpc/revoke_notes_share", { method:"POST", body:{ share_token:token } });
  if (space !== getNotesSpaceToken()) return;
  const url = getShareUrl(token);
  for (const [id,entry] of linkCache) if (entry.url === url) linkCache.delete(id);
  if (outgoing.url === url) {
    outgoing = { ...outgoing, status:"revoked", url:"", expiresAt:"", notice:"" };
    notify("outgoing");
  }
}

function findGame(gameId) {
  return ensureNotesState().games.find((game) => game.id === gameId) || null;
}

function getGameVersion(game) {
  return String(game?.updatedAt || game?.createdAt || "");
}

// ---------------------------------------------------------------------------------------------------
// 发送方

// 从分享面板去登录时记下这一局（本标签页的 sessionStorage）。回来时只有对得上才重新打开分享面板，
// 别人拼出来的 ?panel=share 链接不会替已登录的人生成分享链接。
const SHARE_RETURN_KEY = "botc-share-return";

export function markShareReturn(gameId) {
  try {
    window.sessionStorage?.setItem(SHARE_RETURN_KEY, gameId);
  } catch {
    // 存不下只是回来时不自动打开分享面板。
  }
}

export function takeShareReturn(gameId) {
  try {
    const marked = window.sessionStorage?.getItem(SHARE_RETURN_KEY);
    window.sessionStorage?.removeItem(SHARE_RETURN_KEY);
    return Boolean(gameId) && marked === gameId;
  } catch {
    return false;
  }
}

export function getSharePanelState() {
  const cloud = getCloudState();
  return {
    ...outgoing,
    open: outgoing.status !== "closed",
    game: outgoing.gameId ? findGame(outgoing.gameId) : null,
    configured: cloud.configured,
    signedIn: cloud.signedIn,
  };
}

/** Opens the 分享 panel for a game; signed in, it makes the link straight away (or shows the one made already). */
export function openSharePanel(gameId) {
  const cloud = getCloudState();
  const game = findGame(gameId);
  if (!game) {
    return false;
  }
  outgoing = { ...createClosedOutgoing(), status: "idle", gameId: game.id };
  const cached = linkCache.get(game.id);
  if (cached && cached.version === getGameVersion(game) && Date.parse(cached.expiresAt) > Date.now()) {
    outgoing = { ...outgoing, status: "ready", url: cached.url, expiresAt: cached.expiresAt };
  } else if (cloud.configured && cloud.signedIn) {
    void createShareLink(game.id);
  }
  notify("outgoing");
  return true;
}

export function closeSharePanel({ silent = false } = {}) {
  if (outgoing.status === "closed") {
    return;
  }
  outgoing = createClosedOutgoing();
  if (!silent) {
    notify("outgoing");
  }
}

export function setShareNotice(text) {
  if (outgoing.status === "closed") {
    return;
  }
  outgoing = { ...outgoing, notice: String(text || "") };
  notify("outgoing");
}

// 微信里没有「下载文件」，那个按钮是「复制对局文字」（notes-share-render.js）。
const describeOtherWay = (files) => (isWeChat() ? "「复制对局文字」" : files);

function describeCreateError(error) {
  const text = `${error?.code || ""} ${error?.message || ""}`;
  if (error?.code === "network") {
    return `连不上云端，可能是网络断开了。请检查网络后再试，或改用${describeOtherWay("发送文件")}。`;
  }
  if (error?.signedOut) {
    return error.message || "登录已过期，请重新登录。";
  }
  if (/notes_share_limit_reached/.test(text)) {
    return `你已有 50 个未过期的分享链接，达到上限。等旧链接过期后再试，或改用${describeOtherWay("发送文件")}。`;
  }
  if (/notes_share_too_large|notes_shares_data_size|54000|23514/.test(text) || error?.status === 413) {
    return `这局对局太大，无法生成链接。可以改用${describeOtherWay("发送文件或下载文件")}。`;
  }
  if (/PGRST202|PGRST205|42883|42P01/.test(text) || error?.status === 404) {
    return "云端还没有开通对局分享，请先在 Supabase 执行 supabase/migrations 里的 notes_shares SQL。";
  }
  return `生成链接失败：${error?.message || "未知错误"}`;
}

/**
 * Makes a share link for a saved game. Needs 云同步 login: signed out, nothing is sent and the result says
 * so. Resolves to { ok: true, url, token, expiresAt } or { ok: false, code, error }.
 */
export async function createShareLink(gameId = outgoing.gameId, scope = "public") {
  const request = Symbol();
  if (outgoing.gameId === gameId) outgoing = { ...outgoing, request, scope };
  const game = findGame(gameId);
  const space = getNotesSpaceToken();
  const forPanel = () => space === getNotesSpaceToken() && outgoing.gameId === gameId && outgoing.request === request && outgoing.status !== "closed";
  const stale = { ok: false, code: "space-changed", error: "已切换空间，请重新打开分享面板。" };
  const fail = (code, error) => {
    if (forPanel()) {
      outgoing = { ...outgoing, status: "error", error, url: "", expiresAt: "", notice: "" };
      notify("outgoing");
    }
    return { ok: false, code, error };
  };

  if (!game) {
    return fail("missing", "找不到这局对局。");
  }
  const cloud = getCloudState();
  if (space !== getNotesSpaceToken()) return stale;
  if (!cloud.configured || !cloud.signedIn) {
    return { ok: false, code: "signed-out", error: "登录云同步后才能生成链接。" };
  }

  const version = getGameVersion(game);
  let payload;
  try { payload = createSharePayload(game, scope); }
  catch (error) { return fail("invalid", error.message); }
  if (JSON.stringify(payload).length > SHARE_MAX_CHARS) {
    return fail("too-large", `这局对局太大，无法生成链接。可以改用${describeOtherWay("发送文件或下载文件")}。`);
  }

  if (forPanel()) {
    outgoing = { ...outgoing, status: "creating", error: "", notice: "" };
    notify("outgoing");
  }

  let row;
  try {
    const data = await authedCloudRequest(CREATE_PATH, { method: "POST", body: { game: payload } });
    row = Array.isArray(data) ? data[0] : data;
  } catch (error) {
    if (space !== getNotesSpaceToken()) return stale;
    console.warn("Could not create a share link", error);
    return fail(error?.code || "error", describeCreateError(error));
  }
  if (space !== getNotesSpaceToken()) return stale;
  if (!isShareToken(row?.token)) {
    return fail("bad-response", "云端返回的分享链接无效，请稍后再试。");
  }

  const url = getShareUrl(row.token);
  const expiresAt = String(row.expires_at || new Date(Date.now() + SHARE_TTL_DAYS * 86400000).toISOString());
  if (scope === "public") linkCache.set(gameId, { version, url, expiresAt });
  if (forPanel()) {
    outgoing = { ...outgoing, status: "ready", url, expiresAt, error: "", notice: "" };
    notify("outgoing");
  }
  return { ok: true, url, token: row.token, expiresAt };
}

// ---------------------------------------------------------------------------------------------------
// 接收方

export function getIncomingShare() {
  return incoming;
}

export function isIncomingShareActive() {
  return incoming.status !== "idle";
}

export function clearIncomingShare() {
  if (incoming.status === "idle") {
    return;
  }
  incoming = createIdleIncoming();
}

function incomingError(token, error, retryable = false) {
  incoming = { ...createIdleIncoming(), status: "error", token, error, retryable };
}

function describeReadError(error) {
  if (error?.code === "network") {
    return { text: "连不上云端，可能是网络断开了。联网后点「重试」。", retryable: true };
  }
  if (error?.code === "too_large") {
    return { text: "分享的数据太大，无法打开。", retryable: false };
  }
  const text = `${error?.code || ""} ${error?.message || ""}`;
  if (/PGRST202|PGRST205|42883|42P01/.test(text) || error?.status === 404) {
    return { text: "云端还没有开通对局分享，暂时打不开这个链接。", retryable: false };
  }
  return { text: `读取分享失败：${error?.message || "未知错误"}`, retryable: true };
}

/**
 * Reads the share behind ?share=<token> (no login needed). Shows nothing and imports nothing by itself: the
 * result is kept for the preview (getIncomingShare). The same token is not read twice unless `force`.
 */
export async function loadIncomingShare(token, { force = false } = {}) {
  const value = String(token || "");
  if (!force && incoming.token === value && incoming.status !== "idle") {
    return incoming;
  }

  if (!isShareToken(value)) {
    incomingError(value, "这个分享链接不完整或格式不对，请让对方重新复制链接。");
    notify("incoming");
    return incoming;
  }
  if (!getCloudState().configured) {
    incomingError(value, "这个版本没有连接云端，打不开分享链接。");
    notify("incoming");
    return incoming;
  }

  const loading = { ...createIdleIncoming(), status: "loading", token: value };
  const space = getNotesSpaceToken();
  const isCurrent = () => incoming === loading && space === getNotesSpaceToken();
  incoming = loading;
  notify("incoming");

  let row;
  try {
    const data = await cloudRequest(READ_PATH, {
      method: "POST",
      body: { share_token: value },
      maxBytes: SHARE_READ_MAX_CHARS,
    });
    row = Array.isArray(data) ? data[0] : data;
  } catch (error) {
    if (!isCurrent()) {
      return incoming;
    }
    console.warn("Could not read the shared game", error);
    const { text, retryable } = describeReadError(error);
    incomingError(value, text, retryable);
    notify("incoming");
    return incoming;
  }
  // Cancelled, or another link opened meanwhile.
  if (!isCurrent()) {
    return incoming;
  }

  if (!row || !row.data) {
    incomingError(value, `这个分享链接已失效或不存在（链接 ${SHARE_TTL_DAYS} 天后失效）。请让对方重新分享。`);
    notify("incoming");
    return incoming;
  }

  let game;
  try {
    game = row.data.type === "botc-truth" ? readTruth(row.data) : readSharedGame(row.data);
  } catch (error) {
    console.warn("The shared game could not be read", error);
    // 分享快照也带格式版本。更高的版本不是坏数据：原样留在云端，这台设备更新后就能打开，
    // 所以这里说的是升级，不是「数据无效」。两种情况都不写本机。
    incomingError(value, error?.code === "unsupported-version"
      ? "这个分享由更新版本的应用创建，这台设备还读不了。请刷新页面或更新应用后再打开这个链接。"
      : "分享的对局数据无效，无法打开。");
    notify("incoming");
    return incoming;
  }

  incoming = {
    ...createIdleIncoming(),
    status: "ready",
    token: value,
    payload: row.data,
    game,
    createdAt: typeof row.created_at === "string" ? row.created_at : "",
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : "",
  };
  notify("incoming");
  return incoming;
}

function resetShareState() {
  outgoing = createClosedOutgoing();
  incoming = createIdleIncoming();
  linkCache.clear();
}

onNotesSpaceChange(resetShareState);

// For tests.
export function resetShareForTests() {
  resetShareState();
  listeners.clear();
}
