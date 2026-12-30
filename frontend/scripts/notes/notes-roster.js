import { getGameScriptName } from "../game-script.js";
import { icon } from "../icons.js";
import { state } from "../state.js";
import { escapeHtml } from "../utils.js";
import { notesSpaceKey } from "./notes-spaces.js";

const clean = value => typeof value === "string" ? value.trim().slice(0, 80) : "";
const key = space => notesSpaceKey(space) + ":roster-v1";

function normalize(rows) {
  if (!Array.isArray(rows)) throw new Error("常用玩家档案格式有误");
  return rows.map(row => ({
    name: clean(row?.name), group: clean(row?.group), script: clean(row?.script),
  })).filter(row => row.name);
}

export function profiles(space) {
  const raw = window.localStorage.getItem(key(space));
  return raw === null ? [] : normalize(JSON.parse(raw));
}

function availableProfiles(space) {
  try { return profiles(space); } catch { return []; }
}

export function saveProfiles(space, rows, importing = false) {
  const existing = profiles(space);
  const incoming = normalize(rows);
  const byName = new Map();
  for (const row of importing ? [...incoming, ...existing] : [...existing, ...incoming]) {
    byName.set(row.name, row);
  }
  window.localStorage.setItem(key(space), JSON.stringify([...byName.values()]));
}

export function removeProfile(space,name) {
  window.localStorage.setItem(key(space), JSON.stringify(profiles(space).filter(row=>row.name!==name)));
}

export function seats(draft) {
  return Array.from({ length: draft.playerCount }, (_, i) => ({
    name: clean(draft.roster?.[i]?.name), group: clean(draft.roster?.[i]?.group),
  }));
}

export function editRoster(draft, target, space) {
  const index = Number(target.dataset.rosterSeat);
  const field = target.dataset.rosterField;
  if (field === "remember") {
    draft.rememberRoster = target.checked;
    return;
  }
  const rows = seats(draft);
  if (!rows[index] || !["name", "group"].includes(field)) return;
  rows[index][field] = target.value.slice(0, 80);
  if (field === "name") {
    const match = availableProfiles(space).find(p => p.name === clean(target.value));
    rows[index].group = match?.group || "";
    const group = target.closest(".notes-roster-row")?.querySelector('[data-roster-field="group"]');
    if (group) group.value = rows[index].group;
  }
  draft.roster = rows;
  const count = target.closest("#notesRoster")?.querySelector("[data-roster-count]");
  if (count) count.textContent = describeRoster(rows);
}

function describeRoster(rows) {
  const named = rows.filter(p => clean(p.name)).length;
  return named ? `${named} / ${rows.length}` : "可以不填";
}

export function arrangeSeats(draft, action, index, last, space) {
  const rows = seats(draft);
  if (action === "roster-copy") {
    const players = last?.players.filter(p => !p.isTraveller) || [];
    const saved = availableProfiles(space);
    draft.roster = rows.map((_, i) => {
      const name = clean(players[i]?.name);
      return { name, group: saved.find(p => p.name === name)?.group || "" };
    });
    return;
  }
  function swap(i, j) {
    [rows[i], rows[j]] = [rows[j], rows[i]];
    if (draft.selfSeat === i + 1) draft.selfSeat = j + 1;
    else if (draft.selfSeat === j + 1) draft.selfSeat = i + 1;
  }
  if (action === "roster-shuffle") {
    for (let i = rows.length - 1; i > 0; i--) swap(i, Math.floor(Math.random() * (i + 1)));
  } else if (index > 0 && rows[index]) swap(index, index - 1);
  draft.roster = rows;
}

export function applyRoster(game, draft, space) {
  const rows = seats(draft);
  game.players.forEach((player, i) => { player.name = rows[i]?.name || ""; });
  if (draft.rememberRoster) {
    saveProfiles(space, rows.map(row => ({ ...row, script: game.scriptName || "自由选角" })));
  }
}

export function renderRoster(draft, last, space) {
  let saved = [];
  let warning = "";
  try { saved = profiles(space); }
  catch { warning = "常用玩家档案读取失败，仍可手动输入。"; }
  return `<details class="notes-setup-more" id="notesRoster"${draft.roster || document.querySelector("#notesRoster")?.open ? " open" : ""}>
    <summary><strong>选择玩家与排座</strong><span data-roster-count>${describeRoster(seats(draft))}</span>${icon("next")}</summary>
    <div class="notes-setup-more-body">
    <p class="notes-setup-hint">${warning}输入昵称或从常用玩家中选择。可留空，同名档案按昵称更新。</p>
    <div class="notes-roster-tools">
      <button type="button" class="secondary-link" data-notes-action="roster-copy" ${last ? "" : "disabled"}>复制上局名单</button>
      <button type="button" class="secondary-link" data-notes-action="roster-shuffle">随机排座</button>
    </div>
    <datalist id="notesProfiles">${saved.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml([p.group, getGameScriptName({ scriptName: p.script }, state.scripts)].filter(Boolean).join(" · "))}</option>`).join("")}</datalist>
    ${seats(draft).map((p, i) => `<div class="notes-roster-row">
      <span>${i + 1}号</span>
      <input aria-label="${i + 1}号昵称" maxlength="80" data-roster-seat="${i}" data-roster-field="name" list="notesProfiles" placeholder="昵称" value="${escapeHtml(p.name)}">
      <input aria-label="${i + 1}号分组" maxlength="80" data-roster-seat="${i}" data-roster-field="group" placeholder="分组" value="${escapeHtml(p.group)}">
      <button type="button" class="secondary-link" aria-label="${i + 1}号与上一座交换" data-notes-action="roster-up" data-index="${i}" data-focus-key="roster-up:${i}" ${i ? "" : "disabled"}>↑</button>
    </div>`).join("")}
    <label class="notes-roster-remember"><input type="checkbox" data-roster-field="remember" ${draft.rememberRoster ? "checked" : ""}> 开局时在本机保存昵称、分组和最近剧本</label>
    </div>
  </details>`;
}

export function renderSwap(game) {
  const options = game.players.map(p => `<option value="${Number(p.seat)}">${Number(p.seat)}号 ${escapeHtml(p.name)}</option>`).join("");
  return `<div class="notes-swap">
    <label class="notes-swap-field"><span>原座位</span><select>${options}</select></label>
    <label class="notes-swap-field"><span>目标座位</span><select>${options}</select></label>
    <button type="button" class="secondary-link" data-notes-action="swap-seats">交换座位</button>
  </div>`;
}
