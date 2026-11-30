import { escapeHtml } from "../utils.js";

/**
 * Bottom sheets of the game page ("+ 记一条" on 时间线, the phase picker in the header). Both render
 * through renderNotesSheet and are kept in step with the page by syncNotesSheet, which runs after every
 * notes render: while a sheet is in the page the page behind it does not scroll, Esc closes it and Tab
 * stays inside it; once it is gone the scroll position comes back and focus returns to what opened it.
 */

const LOCK_CLASS = "notes-sheet-locked";
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

// The sheet now shown, or null; set by syncNotesSheet.
let openSheet = null;
// Which trigger opened which sheet: { id, index } among the page's [data-sheet-trigger="id"] elements.
let pendingTrigger = null;
let listenersInstalled = false;

/**
 * Markup of a bottom sheet. `closeAction` is the data-notes-action that closes it (backdrop, 收起 button
 * and Esc all use it); `autofocus` content should carry data-sheet-autofocus.
 */
export function renderNotesSheet({ id, label, title, closeAction, body, className = "" }) {
  return `
    <div class="notes-sheet${className ? ` ${className}` : ""}" data-notes-sheet="${escapeHtml(id)}" role="dialog" aria-modal="true" aria-label="${escapeHtml(label)}">
      <button type="button" class="notes-sheet-backdrop" data-notes-action="${escapeHtml(closeAction)}" tabindex="-1" aria-hidden="true"></button>
      <div class="notes-sheet-panel">
        <div class="notes-sheet-head">
          <strong>${title}</strong>
          <button type="button" class="secondary-link" data-notes-action="${escapeHtml(closeAction)}" data-sheet-close>收起</button>
        </div>
        ${body}
      </div>
    </div>
  `;
}

/** Remember the button that opens a sheet, so focus can return to it (call before the re-render). */
export function noteSheetTrigger(id, button) {
  const triggers = [...(document.querySelectorAll?.(`[data-sheet-trigger="${id}"]`) || [])];
  pendingTrigger = { id, index: Math.max(triggers.indexOf(button), 0) };
}

function getSheetElement() {
  return document.querySelector?.("[data-notes-sheet]") || null;
}

function getFocusable(sheet) {
  return [...(sheet.querySelectorAll?.(FOCUSABLE) || [])].filter(
    (element) => !element.closest?.(".notes-sheet-backdrop"),
  );
}

// Focus without scrolling the page, then scroll only the sheet's own panel so the target is in view
// (the panel is rebuilt on every render and starts at the top).
function focusInside(sheet) {
  const target = sheet.querySelector?.("[data-sheet-autofocus]") || getFocusable(sheet)[0];
  target?.focus?.({ preventScroll: true });
  const panel = sheet.querySelector?.(".notes-sheet-panel");
  if (!target || !panel?.getBoundingClientRect || !target.getBoundingClientRect) {
    return;
  }
  const panelBox = panel.getBoundingClientRect();
  const targetBox = target.getBoundingClientRect();
  if (targetBox.bottom > panelBox.bottom || targetBox.top < panelBox.top) {
    panel.scrollTop += targetBox.top - panelBox.top - (panel.clientHeight - targetBox.height) / 2;
  }
}

function lockPage() {
  document.documentElement?.classList?.add(LOCK_CLASS);
}

function unlockPage() {
  document.documentElement?.classList?.remove(LOCK_CLASS);
}

function handleKeydown(event) {
  const sheet = openSheet && getSheetElement();
  if (!sheet) {
    return;
  }

  // Esc while an input method is composing cancels the composition, not the sheet.
  if (event.isComposing || event.keyCode === 229) {
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    sheet.querySelector("[data-sheet-close]")?.click();
    return;
  }

  if (event.key !== "Tab") {
    return;
  }

  // Keep Tab inside the sheet: wrap from the last control to the first and back.
  const focusable = getFocusable(sheet);
  if (!focusable.length) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (!sheet.contains(active)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function installListeners() {
  if (listenersInstalled || typeof document.addEventListener !== "function") {
    return;
  }
  listenersInstalled = true;
  document.addEventListener("keydown", handleKeydown);
}

/** Bring the page in line with the sheet the last render produced (or did not). */
export function syncNotesSheet() {
  installListeners();
  const sheet = getSheetElement();
  const id = sheet?.dataset?.notesSheet || "";

  if (sheet) {
    if (!openSheet || openSheet.id !== id) {
      const trigger = pendingTrigger?.id === id ? pendingTrigger : { id, index: -1 };
      openSheet = {
        id,
        trigger,
        // Kept from the first sheet when one sheet replaces another.
        scrollY: openSheet ? openSheet.scrollY : Number(window.scrollY) || 0,
      };
      pendingTrigger = null;
      lockPage();
      focusInside(sheet);
    } else if (!sheet.contains(document.activeElement)) {
      // The page was re-rendered under an open sheet: the old focused element is gone.
      focusInside(sheet);
    }
    return;
  }

  if (!openSheet) {
    unlockPage();
    return;
  }

  const closed = openSheet;
  openSheet = null;
  unlockPage();
  const triggers = [...(document.querySelectorAll?.(`[data-sheet-trigger="${closed.id}"]`) || [])];
  const trigger = triggers[closed.trigger.index] || triggers[0];
  // Still on the page the sheet was opened from: put the reader back where they were.
  if (trigger) {
    window.scrollTo?.(0, closed.scrollY);
    trigger.focus?.({ preventScroll: true });
  }
}

/** Leaving /notes for another route: whatever sheet was open is gone, so is the lock. */
export function releaseNotesSheet() {
  openSheet = null;
  pendingTrigger = null;
  unlockPage();
}
