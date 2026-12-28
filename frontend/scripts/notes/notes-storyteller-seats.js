import { icon } from "../icons.js";
import { getDraftOrPlayer } from "../notes-state.js";
import { noteAlignmentOptions, notePlayerViewOptions, state, typeLabels } from "../state.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { getAcquiredAbilitySummary } from "./notes-acquired-abilities.js";
import { renderAcquiredAbilities } from "./notes-acquired-render.js";
import { renderIconButton, renderSegments } from "./notes-chrome.js";
import { formatPhaseLabel, getAliveCount, getTotalPlayerCount, isTravellerPlayer } from "./notes-core.js";
import { getDayExecutionThreshold } from "./notes-day-records.js";
import { renderDeathEditor } from "./notes-death-render.js";
import { describeDeath, getDeathBadge, isDeadStatus, isGhostVoteUsed } from "./notes-death.js";
import { getSeatAngle, renderDialFace } from "./notes-dial.js";
import { findOverlayRole, getShownAlignment, roleAlignment, splitMarkers } from "./notes-overlay-role.js";
import { getRingPlayer } from "./notes-seats-render.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { getOverlayMarkers, getRoleByLooseName, getScriptIdentityOverlayRoles } from "./notes-storyteller-actions.js";
import { isSeatEditorBeside } from "./notes-storyteller-view.js";

// 魔典: the seats as the storyteller sees them, as a list or around the table, and the fields of one of them. They stand
// under the ring in a wide window (isSeatEditorBeside) and in a sheet over the page in a narrow one. Everything here is
// private: nothing of it may be drawn while 隐藏私密信息 is on (renderStorytellerTab).

const alignmentOptions = [
  { value: "good", label: "好" },
  { value: "evil", label: "坏" },
];
const statusOptions = [
  { value: "alive", label: "存活" },
  { value: "night-dead", label: "死亡（非处决）" },
  { value: "executed", label: "处决" },
];
const conditionOptions = [
  { value: "sober", label: "清醒" },
  { value: "poisoned", label: "中毒" },
  { value: "drunk", label: "醉酒" },
];

/** The seat picked on the list or the ring. In a wide window one is always shown, as its fields are part of the page. */
const getStoryPlayer = (game) => getRingPlayer(game) ||
  (isSeatEditorBeside() ? game.players.find(({ id }) => id === state.notes.ui.selectedPlayerId) || game.players[0] : null) || null;

const isImpaired = (player) => ["poisoned", "drunk"].includes(player.condition);

/** What any view shows of a seat. A covered player (酒鬼 …) stands under the real character, with the one he believes in next to it. */
function describeSeat(player, game) {
  const draft = getDraftOrPlayer(player);
  const resolve = (name) => getRoleByLooseName(name, game);
  const overlay = findOverlayRole(draft, resolve);
  const role = overlay || resolve(draft.trueRole);
  const alignment = getShownAlignment(draft, resolve);
  const isTraveller = isTravellerPlayer(player);
  const isDead = isDeadStatus(draft.status);
  return {
    seat: player.seat, draft, role, alignment, isTraveller, isDead,
    name: overlay ? overlay.name : draft.trueRole || "",
    believes: overlay ? draft.trueRole || "" : "",
    type: role?.type || (isTraveller ? "traveller" : ""),
    condition: isImpaired(draft) ? getOptionLabel(conditionOptions, draft.condition) : "",
    // The character's own side goes without saying; a traveller has none, and anybody may change sides.
    side: ["good", "evil"].includes(alignment) && alignment !== roleAlignment(role) && draft.trueRole ? getOptionLabel(noteAlignmentOptions, alignment) : "",
    markers: splitMarkers(draft.storytellerNotes).filter((marker) => !(overlay && marker.startsWith("是") && resolve(marker.slice(1)) === overlay)),
    hasNoVote: isDead && isGhostVoteUsed(game, draft),
    isNew: Boolean(draft.newRoleFirstNight),
  };
}

const describeForReader = ({ seat, draft, name, believes, type, alignment, condition, markers, hasNoVote, isNew, isTraveller }) => [
  `${seat}号位`, draft.name || (isTraveller ? "旅行者" : ""), name || "未设置身份", typeLabels[type] || "",
  believes && `以为自己是${believes}`, `阵营${getOptionLabel(noteAlignmentOptions, alignment)}`,
  describeDeath(draft), hasNoVote && "无票", condition, isNew && "新入场首夜", ...markers,
].filter(Boolean).join("，");

const openSeat = (player, edit = "") =>
  `data-notes-action="select-story-player" data-player-id="${escapeHtml(player.id)}"${edit ? ` data-edit="${edit}"` : ""} ${
    isSeatEditorBeside() ? "" : 'data-sheet-trigger="story-player" aria-haspopup="dialog"'}`;

function renderRow(player, game, selected) {
  const seat = describeSeat(player, game);
  const { draft, name, believes, condition, side, markers, hasNoVote, isNew, isDead, isTraveller, type } = seat;
  const isSelected = player.id === selected?.id;
  const tags = [
    believes && `<b>以为是${escapeHtml(believes)}</b>`,
    condition && `<b class="is-impaired">${condition}</b>`,
    side && `<b>${side}</b>`,
    ...markers.map((marker) => `<b>${escapeHtml(marker)}</b>`),
    isNew && "<b>新入场首夜</b>",
    isDead && `<span>${escapeHtml(describeDeath(draft))}</span>`,
    hasNoVote && "<b>无票</b>",
  ].filter(Boolean);
  return `
    <li class="story-seat-row${isDead ? " is-dead" : ""}${isSelected ? " is-selected" : ""}" data-type="${escapeHtml(type)}">
      <button type="button" class="story-seat-open" ${openSeat(player)} data-focus-key="story-seat:${escapeHtml(player.id)}"${isSeatEditorBeside() ? ` aria-pressed="${isSelected ? "true" : "false"}"` : ""} aria-label="${escapeHtml(describeForReader(seat))}">
        <b class="story-seat-number">${player.seat}</b>
        <span class="story-seat-who"><strong${name ? "" : ' class="is-empty"'}>${escapeHtml(name || "未设置身份")}</strong><small>${escapeHtml(draft.name || (isTraveller ? "旅行者" : ""))}</small></span>
        <span class="story-seat-tags">${tags.join("")}</span>
        ${icon("create")}
      </button>
    </li>
  `;
}

export function renderStoryList(game) {
  const selected = isSeatEditorBeside() ? getStoryPlayer(game) : null;
  return `<ol class="story-seat-list">${game.players.map((player) => renderRow(player, game, selected)).join("")}</ol>`;
}

const shorten = (text, length) => [...text].slice(0, length).join("");

function renderRingSeat(player, game, { index, selected, nameLength }) {
  const seat = describeSeat(player, game);
  const { draft, name, alignment, believes, condition, side, markers, hasNoVote, isDead, isTraveller, type } = seat;
  const isSelected = player.id === selected?.id;
  const marks = [
    believes && "以为", isTraveller && "旅", side, ...markers.map((marker) => shorten(marker, 2)),
  ].filter(Boolean).slice(0, 2);
  const badges = [
    condition && `<b class="is-impaired">${condition}</b>`,
    isDead && `<b>${escapeHtml(getDeathBadge(draft))}</b>`,
    hasNoVote && "<b>无票</b>",
  ].filter(Boolean).slice(0, 2);
  // The first tap picks the seat, a second one opens its fields (they stand next to the ring in a wide window).
  const action = isSelected && !isSeatEditorBeside() ? openSeat(player) : `data-notes-action="select-seat" data-player-id="${escapeHtml(player.id)}"`;
  const classes = [
    "notes-dial-seat", "notes-ring-seat", isDead ? "is-dead" : "", isSelected ? "is-selected" : "", name ? "" : "is-empty",
    type && alignment === "evil" ? "is-evil" : "",
  ].filter(Boolean).join(" ");
  return `
    <button type="button" class="${classes}" data-type="${escapeHtml(type)}" data-seat-angle="${getSeatAngle(index, game.players.length)}" data-focus-key="ring:${escapeHtml(player.id)}" ${action} aria-pressed="${isSelected ? "true" : "false"}" aria-label="${escapeHtml(describeForReader(seat))}">
      <b>${player.seat}</b>
      <span>${escapeHtml(name ? shorten(name, nameLength) : "未设")}</span>
      ${marks.length || badges.length ? `<small class="notes-ring-notes">
        ${marks.length ? `<small class="notes-ring-marks">${marks.map((mark) => `<b>${escapeHtml(mark)}</b>`).join("")}</small>` : ""}
        ${badges.length ? `<small class="notes-ring-badges">${badges.join("")}</small>` : ""}
      </small>` : ""}
    </button>
  `;
}

/** `centre`: the two lines in the middle, the phase unless something else matters more. */
export function renderStoryRing(game, centre = [formatPhaseLabel(game.phaseType, game.phaseNumber), `存活 ${getAliveCount(game)}`]) {
  const count = game.players.length;
  const selected = getStoryPlayer(game);
  const nameLength = count > 15 ? 3 : count > 9 ? 4 : 5;
  return `
    <div class="notes-dial notes-ring story-ring${count > 15 ? " is-full" : count > 9 ? " is-crowded" : ""}" data-seat-count="${count}" role="group" aria-label="说书人魔典座位盘">
      ${renderDialFace(selected ? getSeatAngle(game.players.indexOf(selected), count) : null)}
      <div class="notes-dial-centre"><strong>${escapeHtml(centre[0])}</strong><span>${escapeHtml(centre[1])}</span></div>
      ${game.players.map((player, index) => renderRingSeat(player, game, { index, selected, nameLength })).join("")}
    </div>
  `;
}

export const renderStoryCounts = (game) =>
  `<p class="notes-seat-counts"><strong>存活 ${getAliveCount(game)} / ${getTotalPlayerCount(game)}，</strong><span>${getDayExecutionThreshold(game, Number(game.phaseNumber) || 1)} 票处决</span></p>`;

/** 列表 or 圆桌 is one choice for all games, the player's and the storyteller's (state.notes.ui.playerView). */
export const isRingView = () => state.notes.ui.playerView === "table";

export const renderStorySeatsBar = (game) => `
  <div class="notes-seats-bar">
    ${renderStoryCounts(game)}
    ${renderSegments({ label: "魔典视图", action: "set-player-view", attribute: "data-view", options: notePlayerViewOptions, value: isRingView() ? "table" : "list" })}
  </div>
`;

/** The seat's number and character as a heading. What was typed and is no character's name is in the text font (chrome.css). */
function renderSeatTitle({ seat, name, type, role }) {
  const isKnown = role?.name === name;
  return `<h2>${seat} 号，<span class="story-seat-role${name && !isKnown ? " notes-own-name" : ""}" data-type="${escapeHtml(type)}">${escapeHtml(name || "未设置身份")}</span></h2>`;
}

const describeSeatNote = ({ draft, believes, condition, side, markers, hasNoVote, isNew }) => [
  draft.name, believes && `以为自己是${believes}`, describeDeath(draft), hasNoVote && "无票", condition, side && `阵营${side}`,
  isNew && "新入场首夜", ...markers,
].filter(Boolean).join("，");

// Whoever uses the keyboard stays on the control they have used. The panel under the ring is still there while the sheet
// is open over it: its keys are its own (`scope`), or the focus would go behind the sheet.
const focusKey = (player, field, scope = "story-player") => `data-focus-key="${escapeHtml(`${scope}:${player.id}:${field}`)}"`;

/** One of a few values of a field, a tap each. */
const renderChoice = (player, field, { value, label }, isOn, { next = value, scope } = {}) =>
  `<button type="button" class="notes-choice" data-notes-action="set-story-field" data-player-id="${escapeHtml(player.id)}" data-field="${field}" data-value="${next}" data-choice="${value}" ${focusKey(player, `${field}:${value}`, scope)} aria-pressed="${isOn ? "true" : "false"}">${label}</button>`;

const renderChoices = (player, field, label, options, value) => `
  <div class="story-field" role="group" aria-label="${label}">
    <span>${label}</span>
    <div class="notes-choices">${options.map((option) => renderChoice(player, field, option, option.value === value)).join("")}</div>
  </div>
`;

/** 干扰项 …: the reminder of a character that somebody in this game holds, as his role in the catalogue names it. */
export const getHerringMarkers = (game) => [...new Map(game.players.flatMap((player) => {
  const { role } = describeSeat(player, game);
  return (role?.reminders || []).filter((marker) => /干扰/.test(marker)).map((marker) => [marker, role]);
})).entries()].map(([marker, role]) => ({ marker, role }));

function renderMarkerButton(player, marker, scope) {
  const isOn = splitMarkers(player.storytellerNotes).includes(marker);
  return `<button type="button" class="notes-choice" data-notes-action="toggle-story-marker" data-player-id="${escapeHtml(player.id)}" data-marker="${escapeHtml(marker)}" ${focusKey(player, `marker:${marker}`, scope)} aria-pressed="${isOn ? "true" : "false"}">${escapeHtml(marker)}</button>`;
}

const getCoverMarkers = (game) =>
  [...new Set(getScriptIdentityOverlayRoles(game).flatMap(getOverlayMarkers).map((marker) => String(marker || "").trim()).filter(Boolean))];

/** What is changed most about the seat picked on the ring, a tap each; the rest is in its sheet. `isSetup`: who really is a 酒鬼. */
export function renderStoryPanel(game, { isSetup = false } = {}) {
  const player = getRingPlayer(game);
  if (!player) return isSetup ? "" : `<p class="notes-seat-panel is-empty">点一个座位，在这里改状态和标记。再点一次打开这个座位的全部内容。</p>`;
  const seat = describeSeat(player, game);
  const { draft, type } = seat;
  const note = describeSeatNote(seat);
  const scope = "story-panel";
  // A second tap on the same one takes it off again.
  const toggle = (option) => {
    const isOn = draft.condition === option.value;
    return renderChoice(player, "condition", option, isOn, { next: isOn ? "sober" : option.value, scope });
  };
  const more = `<button type="button" class="notes-choice" ${openSeat(player)}>更多</button>`;
  const buttons = isSetup
    ? getCoverMarkers(game).slice(0, 3).map((marker) => renderMarkerButton(draft, marker, scope))
    : [...conditionOptions.slice(1).map(toggle), renderMarkerButton(draft, "保护", scope)];
  return `
    <section class="notes-seat-panel story-seat-panel" data-type="${escapeHtml(type)}" data-player-id="${escapeHtml(player.id)}" aria-label="${player.seat}号位">
      <div class="notes-seat-panel-head">
        ${renderSeatTitle(seat)}
        <button type="button" class="notes-text-button" ${openSeat(player, "trueRole")}>${draft.trueRole ? "改身份" : "选身份"}</button>
      </div>
      ${note ? `<p class="notes-seat-panel-note">${escapeHtml(note)}</p>` : ""}
      <div class="notes-choices" role="group" aria-label="醉毒和标记">${buttons.join("")}${more}</div>
    </section>
  `;
}

/** Every field of a seat. `isSetup`: the character first, later on what changes during a game. */
export function renderSeatFields(player, game, { isSetup = false } = {}) {
  const seat = describeSeat(player, game);
  const { draft, type, alignment } = seat;
  const role = getRoleByLooseName(draft.trueRole, game);
  const markers = [...getCoverMarkers(game), ...getHerringMarkers(game).map(({ marker }) => marker), "保护"];
  const id = escapeHtml(player.id);
  const identity = `
    <label class="note-field">
      <span>真实身份<small data-type="${escapeHtml(role?.type || "")}">${escapeHtml(role ? typeLabels[role.type] : "未设")}</small></span>
      <input
        data-player-id="${id}"
        data-field="trueRole"
        ${focusKey(player, "trueRole")}
        list="roleNameList"
        value="${escapeHtml(draft.trueRole)}"
        placeholder="输入或搜索身份"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        ${state.notes.ui.storyEdit === "trueRole" ? 'data-sheet-autofocus="select"' : ""}
      />
    </label>
    ${renderChoices(player, "trueAlignment", "真实阵营", alignmentOptions, alignment)}`;
  const current = `
    ${renderChoices(player, "condition", "真实醉毒", conditionOptions, isImpaired(draft) ? draft.condition : "sober")}
    ${renderChoices(player, "status", "真实状态", statusOptions, ["night-dead", "executed"].includes(draft.status) ? draft.status : "alive")}
    ${renderDeathEditor(draft, game)}`;
  return `
    <div class="story-seat-fields" data-player-id="${id}" data-type="${escapeHtml(type)}">
      ${isSetup ? identity + current : current}
      <div class="story-field">
        <span>提醒标记</span>
        <div class="notes-choices is-wrapping" role="group" aria-label="真实标记">${markers.map((marker) => renderMarkerButton(draft, marker)).join("")}</div>
        <input
          data-player-id="${id}"
          data-field="storytellerNotes"
          value="${escapeHtml(draft.storytellerNotes)}"
          placeholder="中毒、保护、红鲱鱼"
          aria-label="提醒标记"
        />
      </div>
      ${isSetup ? "" : identity}
      <label class="note-checkbox">
        <input
          type="checkbox"
          data-player-id="${id}"
          data-field="newRoleFirstNight"
          ${focusKey(player, "newRoleFirstNight")}
          ${draft.newRoleFirstNight ? "checked" : ""}
        />
        <span>新入场首夜</span>
      </label>
      ${renderAcquiredAbilities(draft, game, "storyteller")}
      <div class="story-seat-ability">
        <strong>${escapeHtml(draft.trueRole || "未设置身份")}</strong>
        <small class="notes-acquired-summary">${escapeHtml(getAcquiredAbilitySummary(draft, game, "storyteller"))}</small>
        <p>${escapeHtml(role?.ability || "选择身份后显示能力。")}</p>
      </div>
    </div>
  `;
}

/** The same under the ring of a wide window. */
export function renderSeatInspector(game, options) {
  const player = getStoryPlayer(game);
  if (!player) return "";
  const seat = describeSeat(player, game);
  const note = describeSeatNote(seat);
  return `
    <aside class="notes-seat-panel story-seat-inspector" aria-label="${player.seat}号位">
      <div class="notes-seat-panel-head">${renderSeatTitle(seat)}</div>
      ${note ? `<p class="notes-seat-panel-note">${escapeHtml(note)}</p>` : ""}
      ${renderSeatFields(player, game, options)}
    </aside>
  `;
}

/** And as a sheet over a narrow page, which has 防窥 of its own: it covers the one of the page. */
export function renderSeatSheet(game, options) {
  const { selectedPlayerId, playerSheetOpen } = state.notes.ui;
  const player = playerSheetOpen && !isSeatEditorBeside() ? game.players.find(({ id }) => id === selectedPlayerId) : null;
  if (!player) return "";
  const seat = describeSeat(player, game);
  return renderNotesSheet({
    id: "story-player",
    label: `${player.seat}号位`,
    closeAction: "close-story-player",
    className: "story-player-sheet",
    scrollKey: `story-player:${player.id}`,
    head: `
      <div class="notes-sheet-head">
        <div class="story-sheet-title">${renderSeatTitle(seat)}${seat.draft.name ? `<p>${escapeHtml(seat.draft.name)}</p>` : ""}</div>
        ${renderIconButton({ name: "hide", label: "防窥", action: "privacy" })}
        ${renderIconButton({ name: "close", label: "收起", action: "close-story-player", "data-sheet-close": true, "data-sheet-autofocus": state.notes.ui.storyEdit !== "trueRole" })}
      </div>`,
    body: renderSeatFields(player, game, options),
  });
}
