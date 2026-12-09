// Light / dark appearance. Three choices: 跟随系统 (prefers-color-scheme, the default), 浅色, 深色.
// The choice is stored on its own key, apart from the notes (botc-game-notes-v1), and applied as
// <html data-theme="system|light|dark">; styles/theme.css holds both palettes.
//
// theme-boot.js applies the stored choice before the first paint; this module keeps it applied when the
// reader changes it: the toggle buttons ([data-theme-toggle], one in the site top bar of index.html and
// one on the notes pages, see renderThemeToggle), other tabs changing it, and the <meta> tags.

export const THEME_STORAGE_KEY = "botc-theme";
export const THEME_CHOICES = ["system", "light", "dark"];
// The page background (--paper) of each palette: the browser's own UI colour (<meta name="theme-color">).
export const THEME_COLORS = { light: "#f4f5f1", dark: "#121315" };

const THEME_LABELS = { system: "跟随系统", light: "浅色", dark: "深色" };
const THEME_SHORT_LABELS = { system: "自动", light: "浅色", dark: "深色" };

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

export function getThemeChoice() {
  try {
    return normalizeThemeChoice(getStorage()?.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function getNextThemeChoice(choice) {
  const index = THEME_CHOICES.indexOf(normalizeThemeChoice(choice));
  return THEME_CHOICES[(index + 1) % THEME_CHOICES.length];
}

function themeToggleLabel(choice) {
  return `外观：${THEME_LABELS[choice]}，点按切换`;
}

// The toggle for pages rendered as HTML strings (the notes pages). Clicks are handled by
// initThemeToggle's document listener, so nothing needs wiring after a re-render.
export function renderThemeToggle(className = "") {
  const choice = getThemeChoice();
  return `
    <button
      type="button"
      class="theme-toggle${className ? ` ${className}` : ""}"
      data-theme-toggle
      data-theme-choice="${choice}"
      aria-label="${themeToggleLabel(choice)}"
      title="${themeToggleLabel(choice)}"
    ><span class="theme-toggle-icon" aria-hidden="true"></span><span class="theme-toggle-text">${THEME_SHORT_LABELS[choice]}</span></button>
  `;
}

function syncThemeToggles(choice) {
  globalThis.document?.querySelectorAll?.("[data-theme-toggle]").forEach((button) => {
    button.dataset.themeChoice = choice;
    button.setAttribute("aria-label", themeToggleLabel(choice));
    button.setAttribute("title", themeToggleLabel(choice));
    const text = button.querySelector(".theme-toggle-text");
    if (text) {
      text.textContent = THEME_SHORT_LABELS[choice];
    }
  });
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
  syncThemeToggles(normalized);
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
    // Not stored (private mode, quota): still applied for this page.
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
    setThemeChoice(getNextThemeChoice(button.dataset.themeChoice || getThemeChoice()));
  });

  // Another tab changed it.
  window?.addEventListener?.("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      applyThemeChoice(getThemeChoice());
    }
  });
}
