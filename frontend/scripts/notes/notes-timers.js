import { icon } from "../icons.js";
import { notesSpaceKey } from "./notes-spaces.js";

// 计时器和屏幕常亮。对局页开着就一直走（响铃、震动、常亮），面板收在「更多」里也一样；顶栏下面那一条（renderTimerStrip）让
// 正在走的计时在外面也看得到。

const kinds = { day: "白天讨论", chat: "私聊" };
const defaults = { day: 300, chat: 120 };
let activeKey, interval, audio, lock, requesting = false;
let timers = {};
let failed = false;
const unsaved = new Map();

export function clearTimerSpace() {
  detachTimers();
  unsaved.clear();
}

export function publicDayTimer() {
  const { end, left } = timers.day || {};
  return { end, left };
}

export function remaining(timer, now = Date.now()) {
  return Math.max(0, timer.end ? timer.end - now : timer.left || 0);
}

export function transition(timer, action, seconds, now = Date.now()) {
  const left = remaining(timer, now);
  const duration = Math.min(7200, Math.max(1, Math.round(Number(seconds) || 60)));
  if (action === "start") return { ...timer, duration, end: now + duration * 1000, left: 0 };
  if (action === "pause") return { ...timer, left, end: 0 };
  if (action === "resume" && left) return { ...timer, end: now + left, left: 0 };
  if (action === "extend") return timer.end && left
    ? { ...timer, end: timer.end + 60000 }
    : left ? { ...timer, end: 0, left: left + 60000 }
      : { ...timer, duration: timer.duration || 60, end: now + 60000, left: 0 };
  if (action === "stop") return { ...timer, end: 0, left: 0 };
  return timer;
}

function readStored() {
  const stored = JSON.parse(window.localStorage.getItem(activeKey) || "{}");
  return stored && typeof stored === "object" ? stored : {};
}

/** 同一局的另一个标签页可能开始、暂停或清零过计时：以存着的为准。没存进去的那份只在这个页面里有，留着。 */
export function rereadTimers() {
  if (!activeKey || unsaved.has(activeKey)) return;
  try {
    timers = readStored();
  } catch { /* 读不到就还用手上的 */ }
}

function save() {
  try {
    window.localStorage.setItem(activeKey, JSON.stringify(timers));
    unsaved.delete(activeKey);
    failed = false;
  } catch {
    unsaved.set(activeKey, timers);
    failed = true;
  }
}

function clock(ms) {
  const seconds = Math.ceil(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function wantsLock() {
  if (activeKey && timers.alwaysAwake && !document.hidden) return true;
  return activeKey && timers.awake && !document.hidden &&
    Object.keys(kinds).some(k => timers[k]?.end > Date.now());
}

async function syncLock() {
  if (!wantsLock()) {
    const old = lock;
    lock = null;
    await old?.release().catch(() => {});
    return;
  }
  if (requesting || (lock && !lock.released) || !globalThis.navigator?.wakeLock) return;
  requesting = true;
  const requestedKey = activeKey;
  try {
    lock = await navigator.wakeLock.request("screen");
    if (!wantsLock()) await syncLock();
  } catch {
    if (requestedKey !== activeKey) return;
    timers.alwaysAwake = timers.awake = false;
    const always = document.querySelector('[data-timer-setting="alwaysAwake"]');
    if (always) always.checked = false;
    const warning = document.querySelector("#wakeWarning");
    if (warning) warning.textContent = "设备未允许常亮，请检查省电设置。";
    save();
    const field = document.querySelector('[data-timer-setting="awake"]');
    if (field) field.checked = false;
  } finally { requesting = false; }
}

function play(prime = false) {
  try {
    if (typeof Audio === "undefined") return;
    audio ||= new Audio("/assets/notes-bell.wav");
    audio.muted = prime;
    audio.currentTime = 0;
    audio.play()?.catch(() => {});
  } catch { /* Visual countdown stays available. */ }
}

const getStrip = () => document.querySelector("#notesTimerStrip");
const getPanel = () => document.querySelector("#notesTimers");

function tick() {
  const strip = getStrip();
  const panel = getPanel();
  if (!strip && !panel) return detachTimers();
  for (const k of Object.keys(kinds)) {
    const due = timers[k]?.end;
    if (due && !remaining(timers[k])) {
      // 到点要存一次：先看存着的还是不是这一个，免得盖掉另一个标签页刚开始的计时。
      rereadTimers();
      const stored = timers[k] || {};
      const isSame = stored.end === due;
      if (isSame) {
        timers[k] = transition(stored, "stop");
        save();
      }
      // 另一个标签页先记成结束的也要响；它清零、暂停或重新开始了的不响。
      if (isSame || (stored.duration && !stored.end && !stored.left)) {
        if (stored.sound !== false) play();
        if (stored.vibrate !== false) globalThis.navigator?.vibrate?.(300);
      }
    }
    if (panel) syncRow(panel, k);
  }
  if (panel) panel.querySelector("[role=status]").textContent = failed ? "本机保存失败，刷新后可能丢失计时。" : "";
  if (strip) syncStrip(strip);
  void syncLock();
}

function syncRow(panel, k) {
  const timer = timers[k] || {};
  const left = remaining(timer);
  const row = panel.querySelector('[data-clock="' + k + '"]');
  const output = row.querySelector("output");
  if (output.textContent !== clock(left)) output.textContent = clock(left);
  const toggle = row.querySelector('[data-notes-action="timer-toggle"]');
  toggle.disabled = !left;
  toggle.textContent = timer.end ? "暂停" : "继续";
}

function syncStrip(strip) {
  const text = summary();
  strip.hidden = !text;
  const label = strip.querySelector("[data-timer-summary]");
  if (label.textContent !== text) label.textContent = text;
  strip.querySelector('[data-notes-action="timer-dismiss"]').hidden = hasLeft();
}

const isUsed = (timer) => Boolean(timer?.duration || timer?.left);
const hasLeft = () => Object.keys(kinds).some((k) => timers[k] && remaining(timers[k]));

function summary() {
  return Object.entries(kinds).filter(([k]) => isUsed(timers[k])).map(([k, label]) => {
    const left = remaining(timers[k]);
    return label + " " + (left ? clock(left) + (timers[k].end ? "" : " 暂停") : "结束");
  }).join(" · ");
}

export function detachTimers() {
  if (interval) window.clearInterval(interval);
  interval = null;
  activeKey = null;
  timers = {};
  globalThis.document?.removeEventListener?.("visibilitychange", tick);
  void syncLock();
}

export function attachTimers() {
  if (!activeKey || !(getStrip() || getPanel())) return;
  tick();
  interval = window.setInterval(tick, 500);
  document.addEventListener("visibilitychange", tick);
}

/** 换到这一局的计时。画条和面板之前先叫它，画完叫 attachTimers。 */
export function openTimers(space, gameId) {
  activeKey = notesSpaceKey(space) + ":timers:" + encodeURIComponent(gameId);
  failed = false;
  try {
    timers = readStored();
  } catch { timers = {}; failed = true; }
  if (unsaved.has(activeKey)) {
    timers = unsaved.get(activeKey);
    failed = true;
  }
}

/** 顶栏下面的一条：正在走、暂停和刚结束的计时。点它打开面板，都结束了可以收起来。 */
export function renderTimerStrip() {
  const text = summary();
  return `<div class="notes-timer-strip" id="notesTimerStrip" ${text ? "" : "hidden"}>
    <button type="button" class="notes-timer-strip-open" data-notes-action="open-menu" data-menu="timers" data-sheet-trigger="timers" aria-haspopup="dialog">${icon("timer")}<span data-timer-summary>${text}</span></button>
    <button type="button" class="notes-icon-button" data-notes-action="timer-dismiss" aria-label="收起已结束的计时" ${hasLeft() ? "hidden" : ""}>${icon("close")}</button>
  </div>`;
}

export function renderTimerPanel() {
  return `<div id="notesTimers">
    ${Object.entries(kinds).map(([k, label]) => {
      const timer = timers[k] || {};
      return `<div data-clock="${k}">
        <strong>${label}</strong> <output>${clock(remaining(timer))}</output>
        <label><input aria-label="${label}秒数" type="number" min="1" max="7200" value="${Number(timer.duration) || defaults[k]}"> 秒</label>
        <button type="button" class="secondary-link" data-notes-action="timer-start">开始</button>
        <button type="button" class="secondary-link" data-notes-action="timer-toggle">暂停</button>
        <button type="button" class="secondary-link" data-notes-action="timer-extend">+1 分钟</button>
        <button type="button" class="secondary-link" data-notes-action="timer-stop">清零</button>
        <label><input type="checkbox" data-timer-setting="sound" ${timer.sound !== false ? "checked" : ""}>声音</label>
        ${globalThis.navigator?.vibrate ? `<label><input type="checkbox" data-timer-setting="vibrate" ${timer.vibrate !== false ? "checked" : ""}>震动</label>` : ""}
      </div>`;
    }).join("")}
    ${globalThis.navigator?.wakeLock ? `<label><input type="checkbox" data-timer-setting="awake" ${timers.awake ? "checked" : ""}>计时期间保持屏幕常亮</label>` : ""}
    ${globalThis.navigator?.wakeLock ? `<label><input type="checkbox" data-timer-setting="alwaysAwake" ${timers.alwaysAwake ? "checked" : ""}>本局全程常亮</label><small id="wakeWarning" role="alert"></small>` : "<small>当前浏览器不支持屏幕常亮</small>"}
    <p>仅在本页打开时提醒，后台或静音时可能无声。</p>
    <span role="status"></span>
  </div>`;
}

export function timerSetting(target) {
  const setting = target.dataset?.timerSetting;
  if (!setting) return false;
  if (setting === "awake" || setting === "alwaysAwake") {
    timers[setting] = target.checked;
    const warning = document.querySelector("#wakeWarning");
    if (warning) warning.textContent = "";
  }
  else {
    const k = target.closest("[data-clock]").dataset.clock;
    (timers[k] ||= {})[setting] = target.checked;
    if (setting === "sound" && target.checked) play(true);
  }
  save();
  tick();
  return true;
}

export function timerAction(button) {
  if (button.dataset.notesAction === "timer-dismiss") {
    Object.keys(kinds).filter((k) => timers[k] && !remaining(timers[k])).forEach((k) => { delete timers[k].duration; });
    save();
    tick();
    return;
  }
  const row = button.closest("[data-clock]");
  const k = row.dataset.clock;
  const timer = timers[k] || {};
  let action = button.dataset.notesAction.slice(6);
  if (action === "toggle") action = timer.end ? "pause" : "resume";
  if (["start", "resume", "extend"].includes(action) && timer.sound !== false) play(true);
  timers[k] = transition(timer, action, row.querySelector("input").value);
  if (action === "stop") delete timers[k].duration;
  save();
  tick();
}
