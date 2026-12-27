import { icon } from "../icons.js";
import { escapeHtml } from "../utils.js";

// The parts all notes screens share: the line at the top of a screen, its icon buttons, and the tiles of a menu sheet.

const toAttributes = (data = {}) =>
  Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([name, value]) => (value === true ? name : `${name}="${escapeHtml(value)}"`))
    .join(" ");

/** A button that shows only an icon; `label` is what a screen reader says. */
export function renderIconButton({ name, label, action, className = "", ...attributes }) {
  return `<button type="button" class="notes-icon-button${className ? ` ${className}` : ""}" data-notes-action="${escapeHtml(action)}" aria-label="${escapeHtml(label)}" ${toAttributes(attributes)}>${icon(name)}</button>`;
}

/** The line at the top of a screen without the site's header: the way back, the title, and what belongs to the screen. */
export function renderPageBar({ title, back, backLabel = "返回", actions = "" }) {
  return `
    <header class="notes-page-bar${back ? " has-back" : ""}">
      ${back ? renderIconButton({ name: "back", label: backLabel, action: back }) : ""}
      <h1>${escapeHtml(title)}</h1>
      ${actions ? `<div class="notes-page-bar-actions">${actions}</div>` : ""}
    </header>
  `;
}

/** One tile of a menu sheet, which it closes (data-menu-item, notes-actions.js). With `href` it is a link of the site. */
export function renderTile({ name, label, note = "", action = "", href = "", className = "", ...attributes }) {
  const inner = `${icon(name)}<span>${escapeHtml(label)}${note ? `<small>${escapeHtml(note)}</small>` : ""}</span>`;
  const classes = `notes-tile${className ? ` ${className}` : ""}`;
  return href
    ? `<a class="${classes}" href="${escapeHtml(href)}" data-link ${toAttributes(attributes)}>${inner}</a>`
    : `<button type="button" class="${classes}" data-notes-action="${escapeHtml(action)}" data-menu-item ${toAttributes(attributes)}>${inner}</button>`;
}
