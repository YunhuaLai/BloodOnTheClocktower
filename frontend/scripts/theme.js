// Light / dark appearance. Three choices: 跟随系统 (prefers-color-scheme, the default), 浅色, 深色.
// The choice is stored on its own key, apart from the notes (botc-game-notes-v2), and applied as
// <html data-theme="system|light|dark">; styles/theme.css holds both palettes.
//
// theme-boot.js applies the stored choice before the first paint; this module keeps it applied when the
// reader changes it: the toggle buttons ([data-theme-toggle], one in the site top bar of index.html and
// one on the notes pages, see renderThemeToggle), other tabs changing it, and the <meta> tags.
//
// The buttons hold no state of their own: each carries all three icons and labels and the stylesheet shows the
// ones matching <html data-theme> (styles/base.css). In the top bar only the icon is seen, the label is for
// screen readers. So the static top-bar button is right from the first paint,
// a re-rendered notes page needs nothing filled in, and a choice that could not be stored (storage full or
// blocked) still shows and cycles correctly, because the applied attribute, not storage, is the truth.

import { icon } from "./icons.js";

export const THEME_STORAGE_KEY = "botc-theme";
export const THEME_CHOICES = ["system", "light", "dark"];
// The page background (--paper) of each palette: the browser's own UI colour (<meta name="theme-color">).
export const THEME_COLORS = { light: "#f3f4f8", dark: "#0f1220" };

function normalizeThemeChoice(value) {
  return value === "light" || value === "dark" ? value : "system";
}

function getStorage() {
  try {
    return globalThis.window?.localStorage || null;
  } catch {
    return null;
  }
}

function getStoredThemeChoice() {
  try {
    return normalizeThemeChoice(getStorage()?.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

// The choice in effect on this page: what <html data-theme> says (set by theme-boot.js before the first
// paint, then by every change), falling back to storage only before anything has been applied.
export function getThemeChoice() {
  const applied = globalThis.document?.documentElement?.getAttribute?.("data-theme");
  return applied ? normalizeThemeChoice(applied) : getStoredThemeChoice();
}

export function getNextThemeChoice(choice) {
  const index = THEME_CHOICES.indexOf(normalizeThemeChoice(choice));
  return THEME_CHOICES[(index + 1) % THEME_CHOICES.length];
}

const THEME_LABELS = { system: "自动", light: "浅色", dark: "深色" };

// The button's markup, the same as the static one in index.html. Its accessible name is the label with a hidden
// "外观：" in front ("外观：自动"). Clicks are handled by initThemeToggle's document listener.
export function renderThemeToggle(className = "") {
  const icons = THEME_CHOICES.map((choice) => `<span class="theme-toggle-icon" data-theme-label="${choice}">${icon(`theme-${choice}`)}</span>`).join("");
  const labels = THEME_CHOICES.map((choice) => `<span class="theme-toggle-text" data-theme-label="${choice}">${THEME_LABELS[choice]}</span>`).join("");
  return `<button type="button" class="theme-toggle${className ? ` ${className}` : ""}" data-theme-toggle>${icons}<span class="visually-hidden">外观：</span>${labels}</button>`;
}

function syncThemeMeta(choice) {
  const document = globalThis.document;
  if (!document?.querySelectorAll) {
    return;
  }
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    // 跟随系统: each tag's own media query picks it, as written in index.html.
    const palette =
      choice === "system" ? (/dark/.test(meta.getAttribute("media") || "") ? "dark" : "light") : choice;
    meta.setAttribute("content", THEME_COLORS[palette]);
  });
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", choice === "system" ? "light dark" : choice);
}

export function applyThemeChoice(choice) {
  const normalized = normalizeThemeChoice(choice);
  globalThis.document?.documentElement?.setAttribute("data-theme", normalized);
  syncThemeMeta(normalized);
  return normalized;
}

// Stores and applies a choice. 跟随系统 removes the key, so a reader who never chose has nothing stored.
export function setThemeChoice(choice) {
  const normalized = normalizeThemeChoice(choice);
  try {
    const storage = getStorage();
    if (normalized === "system") {
      storage?.removeItem(THEME_STORAGE_KEY);
    } else {
      storage?.setItem(THEME_STORAGE_KEY, normalized);
    }
  } catch {
    // Not stored (private mode, quota shared with the notes): still applied for this page.
  }
  return applyThemeChoice(normalized);
}

let initialized = false;

export function initThemeToggle() {
  const window = globalThis.window;
  const document = globalThis.document;
  if (initialized || !document?.addEventListener) {
    return;
  }
  initialized = true;

  applyThemeChoice(getThemeChoice());

  document.addEventListener("click", (event) => {
    const button = event.target?.closest?.("[data-theme-toggle]");
    if (!button) {
      return;
    }
    event.preventDefault();
    setThemeChoice(getNextThemeChoice(getThemeChoice()));
  });

  // Another tab changed it.
  window?.addEventListener?.("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      applyThemeChoice(getStoredThemeChoice());
    }
  });
}
