import { icon } from "../icons.js";
import { escapeHtml } from "../utils.js";

// The parts all notes screens share: the line at the top of a screen, its icon buttons, and the tiles of a menu sheet.

const toAttributes = (data = {}) =>
  Object.entries(data)
    .filter(([, value]) => value !== undefined && value !== false)
    .map(([name, value]) => (value === true ? name : `${name}="${escapeHtml(value)}"`))
    .join(" ");

/** A button that shows only an icon; `label` is what a screen reader says. With `text` the words stand next to it. */
export function renderIconButton({ name, label, text = "", action, className = "", ...attributes }) {
  const classes = `notes-icon-button${text ? " has-text" : ""}${className ? ` ${className}` : ""}`;
  return `<button type="button" class="${classes}" data-notes-action="${escapeHtml(action)}" aria-label="${escapeHtml(label)}" ${toAttributes(attributes)}>${icon(name)}${text ? `<span>${escapeHtml(text)}</span>` : ""}</button>`;
}

/** Two or three views of the same thing, side by side: 列表 / 圆桌. `attribute` is the data-* that says which one. */
export function renderSegments({ label, action, attribute, options, value, className = "" }) {
  return `
    <div class="notes-segments${className ? ` ${className}` : ""}" role="group" aria-label="${escapeHtml(label)}">
      ${options.map((option) => `<button type="button" class="notes-segment" data-notes-action="${escapeHtml(action)}" ${attribute}="${escapeHtml(option.value)}" data-focus-key="${escapeHtml(`${action}:${option.value}`)}" aria-pressed="${option.value === value ? "true" : "false"}">${escapeHtml(option.label)}</button>`).join("")}
    </div>
  `;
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

/** One row of a menu sheet, for what is used less than the tiles; `value` stands at its end. */
export function renderMenuRow({ label, value = "", action = "", href = "", ...attributes }) {
  const inner = `<span>${escapeHtml(label)}</span>${value ? `<small>${escapeHtml(value)}</small>` : ""}${icon("next")}`;
  return href
    ? `<a class="notes-menu-row" href="${escapeHtml(href)}" data-link ${toAttributes(attributes)}>${inner}</a>`
    : `<button type="button" class="notes-menu-row" data-notes-action="${escapeHtml(action)}" data-menu-item ${toAttributes(attributes)}>${inner}</button>`;
}
