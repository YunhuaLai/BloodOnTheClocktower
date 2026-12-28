import { icon } from "../icons.js";
import { escapeHtml } from "../utils.js";

/**
 * Bottom sheets of the notes page (a seat, 「记一条信息」, 更多, the phase picker, 分享). They render through
 * renderNotesSheet and are kept in step with the page by syncNotesSheet, which runs after every notes render:
 * while a sheet is in the page the page behind it does not scroll, Esc closes it and Tab stays inside it; once
 * it is gone the scroll position comes back and focus returns to what opened it.
 */

const LOCK_CLASS = "notes-sheet-locked";
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])';

// The sheet now shown, or null; set by syncNotesSheet.
let openSheet = null;
// A sheet that went with the page behind it (防窥 while it was open); it comes back when the page does.
let hiddenSheet = null;
// What opens the next sheet: `sheet` is its id, the rest says which button it was, { id, playerId, index } among the page's
// [data-sheet-trigger="id"] elements of that player (none for a sheet that is not about one), and the `top` it had on the
// screen. A sheet opened from another one goes back to what opened the first.
let pendingTrigger = null;
let listenersInstalled = false;
// What stands above every sheet of the notes page: the save alert, which is behind the sheet on the page itself.
let renderNotice = () => "";

/** `render`: markup with data-sheet-notice on it. It is gone when /notes is left (releaseNotesSheet). */
export function setSheetNotice(render) {
  renderNotice = render;
}

/**
 * Markup of a bottom sheet. `closeAction` is the data-notes-action that closes it (backdrop, 收起 button
 * and Esc all use it); `autofocus` content should carry data-sheet-autofocus, "select" for a field to be typed over. With a `scrollKey` the sheet
 * stays scrolled where it is when the page is drawn again (renderGamePage in notes-shell.js). A sheet with a
 * header of its own passes it as `head`, or "" when it is part of the body: its button that closes the sheet
 * must carry data-sheet-close.
 */
export function renderNotesSheet({ id, label, title, closeAction, body, className = "", scrollKey = "", head }) {
  const header = head ?? `
        <div class="notes-sheet-head">
          <h2>${title}</h2>
          <button type="button" class="notes-icon-button" data-notes-action="${escapeHtml(closeAction)}" data-sheet-close aria-label="收起">${icon("close")}</button>
        </div>`;
  return `
    <div class="notes-sheet${className ? ` ${className}` : ""}" data-notes-sheet="${escapeHtml(id)}" role="dialog" aria-modal="true" aria-label="${escapeHtml(label)}">
      <button type="button" class="notes-sheet-backdrop" data-notes-action="${escapeHtml(closeAction)}" tabindex="-1" aria-hidden="true"></button>
      ${renderNotice()}
      <div class="notes-sheet-panel"${scrollKey ? ` data-scroll-key="${escapeHtml(scrollKey)}"` : ""}>
        ${header}
        ${body}
      </div>
    </div>
  `;
}

const getTriggers = (id) => [...(document.querySelectorAll?.(`[data-sheet-trigger="${id}"]`) || [])];
const isAbout = (playerId) => (trigger) => (trigger.dataset?.playerId || "") === playerId;

/** Remember the button that opens a sheet, so focus can return to it (call before the re-render). */
export function noteSheetTrigger(id, button) {
  if (openSheet && button?.closest?.("[data-notes-sheet]")) {
    pendingTrigger = { ...openSheet.trigger, sheet: id };
    return;
  }
  const playerId = button?.dataset?.playerId || "";
  const index = getTriggers(id).filter(isAbout(playerId)).indexOf(button);
  pendingTrigger = { sheet: id, id, playerId, index: Math.max(index, 0), top: button?.getBoundingClientRect?.().top };
}

function getSheetElement() {
  return document.querySelector?.("[data-notes-sheet]") || null;
}

// Inside a closed <details> only its own <summary> can be reached.
function isFolded(element) {
  const details = element.closest?.("details:not([open])");
  if (!details) {
    return false;
  }
  return element.closest("summary")?.parentElement !== details || isFolded(details.parentElement);
}

function getFocusable(sheet) {
  return [...(sheet.querySelectorAll?.(FOCUSABLE) || [])].filter(
    (element) =>
      !element.closest?.(".notes-sheet-backdrop") &&
      !isFolded(element) &&
      (!element.getClientRects || element.getClientRects().length > 0),
  );
}

const describeControl = (element) => JSON.stringify([element.tagName, element.id, element.name, { ...element.dataset }]);

/**
 * The control in use in the open sheet, noted before the page is drawn again and found back after it: every
 * edit in a sheet redraws the page, and losing the focus would fold the phone's keyboard mid-form. Controls are
 * told apart by their data-* attributes and, among equal ones, by their order.
 */
export function captureSheetFocus() {
  const sheet = getSheetElement();
  const active = document.activeElement;
  if (!active || !sheet?.contains?.(active) || typeof sheet.querySelectorAll !== "function") {
    return null;
  }
  const controls = getFocusable(sheet);
  const mark = describeControl(active);
  const focus = {
    id: sheet.dataset.notesSheet,
    mark,
    nth: controls.filter((control) => describeControl(control) === mark).indexOf(active),
    index: controls.indexOf(active),
    count: controls.length,
    tagName: active.tagName,
    top: active.getBoundingClientRect?.().top,
  };
  try {
    // null, or an error in some browsers, for fields without a text selection (numbers, selects).
    if (typeof active.selectionStart === "number") focus.selection = [active.selectionStart, active.selectionEnd];
  } catch {
    // Nothing to put back.
  }
  return focus;
}

/**
 * Puts back what captureSheetFocus noted, with the control in the same place on the screen: a role that was just
 * filled in adds its fields above the one tapped next. Without a match syncNotesSheet moves the focus into the sheet.
 */
export function restoreSheetFocus(focus) {
  const sheet = focus && getSheetElement();
  if (!sheet || sheet.dataset.notesSheet !== focus.id) {
    return;
  }
  const controls = getFocusable(sheet);
  const same = controls.filter((control) => describeControl(control) === focus.mark);
  // A button whose data-* changed with the tap (picked → not picked) is still in the same place.
  const inPlace = controls.length === focus.count ? controls[focus.index] : null;
  const target = same[focus.nth] || same[0] || (inPlace?.tagName === focus.tagName ? inPlace : null);
  target?.focus?.({ preventScroll: true });
  const moved = target?.getBoundingClientRect?.().top - focus.top;
  const panel = moved ? sheet.querySelector(".notes-sheet-panel") : null;
  if (panel) panel.scrollTop += moved;
  if (target && focus.selection) {
    try {
      target.setSelectionRange?.(...focus.selection);
    } catch {
      // This field has no text selection.
    }
  }
}

// Focus without scrolling the page, then scroll only the sheet's own panel so the target is in view
// (the panel is rebuilt on every render and starts at the top).
function focusInside(sheet) {
  const target = sheet.querySelector?.("[data-sheet-autofocus]") || getFocusable(sheet).find((element) => !element.closest?.("[data-sheet-notice]"));
  target?.focus?.({ preventScroll: true });
  // The cursor would stand in front of what is there. Not select(): Safari on a phone does nothing then.
  if (target?.dataset?.sheetAutofocus === "select") target.setSelectionRange?.(0, target.value.length);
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
  // A <dialog> open above the sheet has the keys to itself: the browser closes it on Esc and keeps Tab inside it.
  if (!sheet || document.querySelector("dialog[open]")) {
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
      const returning = !openSheet && !pendingTrigger && hiddenSheet?.id === id ? hiddenSheet : null;
      const trigger = pendingTrigger?.sheet === id ? pendingTrigger : { id, playerId: "", index: -1 };
      openSheet = returning || {
        id,
        trigger,
        // Kept from the first sheet when one sheet replaces another.
        scrollY: openSheet ? openSheet.scrollY : Number(window.scrollY) || 0,
      };
      pendingTrigger = null;
      hiddenSheet = null;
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
  const triggers = getTriggers(closed.trigger.id);
  const own = triggers.filter(isAbout(closed.trigger.playerId));
  const trigger = own[closed.trigger.index] || own[0] || triggers[0];
  // Still on the page the sheet was opened from: put the reader back where they were, with what they tapped in
  // the same place on the screen, even if the sheet has added or removed something above it.
  if (trigger) {
    window.scrollTo?.({ top: closed.scrollY, behavior: "instant" });
    const place = trigger.getBoundingClientRect?.();
    // Not for one that is hidden by now (the strip of a timer that was cleared in the sheet).
    const moved = place?.height === 0 ? 0 : place?.top - closed.trigger.top;
    if (moved) window.scrollTo?.({ top: closed.scrollY + moved, behavior: "instant" });
    trigger.focus?.({ preventScroll: true });
  } else {
    hiddenSheet = closed;
  }
}

/** The id of the sheet on the page as last drawn, or "". */
export const getOpenSheetId = () => openSheet?.id || "";

/** Leaving /notes for another route: whatever sheet was open is gone, so is the lock. */
export function releaseNotesSheet() {
  openSheet = null;
  hiddenSheet = null;
  pendingTrigger = null;
  renderNotice = () => "";
  unlockPage();
}
