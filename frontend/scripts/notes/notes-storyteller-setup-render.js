import { getJinxesForRoleIds } from "../catalog-helpers.js";
import { getClaimRoleOptions, getGameScript, getRoomFabledRoleOptions, isCustomRoleGame } from "../notes-claims.js";
import { createDefaultStorytellerState } from "../notes-state.js";
import { typeLabels } from "../state.js";
import { escapeHtml } from "../utils.js";
import { getResidentPlayers, getStandardSetup, getTravellerPlayers, isTravellerPlayer } from "./notes-core.js";
import { findOverlayRole, splitMarkers } from "./notes-overlay-role.js";
import { getAllowedSetup, isCoveringRole, isRandomAssignableRole } from "./notes-setup-planner.js";
import { getAssignedSetupAlertRoles, getCoverNotes, getOverlayMarkers, getRoleByLooseName, getRoleSetupNotes, getScriptIdentityOverlayRoles } from "./notes-storyteller-actions.js";
import { isInfoNight } from "./notes-storyteller-evil-info.js";
import { getHerringMarkers } from "./notes-storyteller-seats.js";
import { countAssigned } from "./notes-storyteller-view.js";

// 分配身份 and, once the game is under way, 开局配置: everything about the setup but the seats themselves
// (notes-storyteller-seats.js) and the two buttons at the foot of the screen (notes-storyteller-dock.js).

export function getStorytellerState(game) {
  return {
    ...createDefaultStorytellerState(),
    ...(game?.storyteller || {}),
    bluffs: Array.isArray(game?.storyteller?.bluffs)
      ? game.storyteller.bluffs
      : [],
  };
}

function getStorytellerSetupSummary(game) {
  const standard = getStandardSetup(game.playerCount);
  // A 是X marker (酒鬼 ...) takes X's place in the setup, not that of the role the player believes in.
  const inPlay = getResidentPlayers(game)
    .map((player) => findOverlayRole(player, (name) => getRoleByLooseName(name, game)) || getRoleByLooseName(player.trueRole, game))
    .filter(Boolean);
  const counts = Object.fromEntries(Object.keys(standard).map((type) => [type, inPlay.filter((role) => role.type === type).length]));
  // 男爵, 教父 or a fabled 哨兵 change how many there may be.
  // Without a script to go by (or one that is not here) every character can be chosen: that says nothing about this game.
  const onScript = isCustomRoleGame(game) || getGameScript(game) ? getClaimRoleOptions(game) : [];
  const allowed = getAllowedSetup([...inPlay, ...getRoomFabledRoleOptions(game)], game.playerCount, counts, onScript);

  const setupRows = Object.keys(standard).map((type) => ({
    type,
    label: typeLabels[type],
    expected: allowed[type],
    actual: counts[type],
    ok: allowed[type].includes(counts[type]),
    isStandard: counts[type] === standard[type],
  }));
  const travellerCount = getTravellerPlayers(game).length;
  return travellerCount
    ? [...setupRows, { type: "traveller", label: typeLabels.traveller, expected: [travellerCount], actual: travellerCount, ok: true, isStandard: true }]
    : setupRows;
}

/** The number there is with what it may be: 「2/2」, 「1（应为 0 或 2）」, 「1（应为 0~6）」. */
function formatCount({ actual, expected }) {
  if (!expected.length) return `${actual}（人数不够）`;
  if (expected.length === 1) return `${actual}/${expected[0]}`;
  const [first] = expected;
  const isRange = expected.length > 2 && expected.every((number, index) => number === first + index);
  return `${actual}（应为 ${isRange ? `${first}~${expected.at(-1)}` : expected.join(" 或 ")}）`;
}

const countBluffs = (storyteller) => storyteller.bluffs.filter((value) => String(value || "").trim()).length;

function renderStorytellerSetupChecklist(game, storyteller, setup) {
  const residents = getResidentPlayers(game);
  const assignedCount = countAssigned(game);
  const countsMatch = setup.every((item) => item.ok);
  const matchText = setup.every((item) => item.isStandard) ? "类型人数符合标准配置" : "类型人数符合配置（含角色增减）";
  const bluffCount = countBluffs(storyteller);
  const specialCount =
    getScriptIdentityOverlayRoles(game).length + getAssignedSetupAlertRoles(game).length;
  const items = [
    {
      ok: assignedCount === residents.length,
      text: `身份分配 ${assignedCount}/${residents.length}`,
    },
    {
      ok: countsMatch,
      text: countsMatch ? matchText : "类型人数需要复核",
    },
    {
      ok: bluffCount === 3,
      text: `恶魔伪装 ${bluffCount}/3`,
    },
    {
      ok: specialCount === 0,
      text: specialCount ? `特殊配置 ${specialCount} 项需人工确认` : "无额外配置提醒",
    },
  ];

  return `
    <section class="story-setup-checklist" aria-label="开局检查清单">
      <h3>开局检查</h3>
      <ul>
        ${items.map((item) => `<li class="${item.ok ? "is-ok" : "is-warn"}">${item.ok ? "✓" : "!"} ${escapeHtml(item.text)}</li>`).join("")}
      </ul>
    </section>
  `;
}

function renderStorytellerSetupAlerts(game) {
  const overlayRoles = getScriptIdentityOverlayRoles(game);
  const setupAlertRoles = getAssignedSetupAlertRoles(game);

  if (!overlayRoles.length && !setupAlertRoles.length) {
    return "";
  }

  return `
    <div class="story-setup-alerts">
      ${overlayRoles
        .map((role) => {
          const notes = getRoleSetupNotes(role);
          return `
            <article class="story-setup-alert">
              <strong>${escapeHtml(role.name)} 标记需手动放置</strong>
              <p>${escapeHtml(`标记：${getOverlayMarkers(role).join("、")}。需手动处理。`)}</p>
              ${notes.length ? `<small>${escapeHtml(notes.join("；"))}</small>` : ""}
            </article>
          `;
        })
        .join("")}
      ${setupAlertRoles
        .map((role) => {
          const notes = getRoleSetupNotes(role);
          return `
            <article class="story-setup-alert is-danger">
              <strong>${escapeHtml(role.name)} 会影响开局配置</strong>
              <p>${escapeHtml(
                notes.length
                  ? notes.join("；")
                  : "检查配置人数。",
              )}</p>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

// What still has to be put right, for the line that stays on the page when the setup is folded away. 特殊配置 is not in
// it: a script with 酒鬼 always has such a reminder, and one that asks for something shows in the counts as well.
function getSetupProblems(game, setup) {
  const missing = getResidentPlayers(game).length - countAssigned(game);
  if (missing) return [`${missing} 人还没有身份`];
  const bluffs = countBluffs(getStorytellerState(game));
  return [
    ...setup.filter((item) => !item.ok).map((item) => `${item.label} ${formatCount(item)}`),
    ...(isInfoNight(game) && bluffs < 3 ? [`恶魔伪装 ${bluffs}/3`] : []),
  ];
}

function renderPlanner(game) {
  const plan = game.storyteller?.plan || {};
  const roles = getClaimRoleOptions(game).filter(r => ["townsfolk", "outsider", "minion", "demon"].includes(r.type));
  const pool = roles.filter(isRandomAssignableRole);
  const names = ids => pool.filter(r => ids.includes(r.id)).map(r => r.name).join("、");
  const options = (ids, choices = pool) => choices.map(r =>
    `<option value="${escapeHtml(r.id)}" ${ids?.includes(r.id) ? "selected" : ""}>${escapeHtml(typeLabels[r.type] + " · " + r.name)}</option>`).join("");
  function card({ ids, bluffs, cover }, index) {
    const warnings = getJinxesForRoleIds(ids).map(j => j.name + "：" + j.rule);
    const notes = [...getCoverNotes(cover, game), ...pool.filter(r => ids.includes(r.id)).flatMap(getRoleSetupNotes)];
    return `<article class="story-plan">
      <strong>${index === "saved" ? "已保存" : "方案 " + (index + 1)} · ${escapeHtml(names(ids))}</strong>
      <p>推荐伪装：${escapeHtml(names(bluffs) || "暂无")}</p>
      <p>相克：${escapeHtml(warnings.join("；") || "未匹配到已收录规则")}</p>
      ${notes.map(note => `<p>${escapeHtml(note)}</p>`).join("")}
      ${index === "saved" ? "" : `<button type="button" class="secondary-link" data-notes-action="plan-save" data-index="${index}">保存为本局配置</button>`}
      <button type="button" class="secondary-link" data-notes-action="plan-apply" data-index="${index}">复核后随机分配</button>
    </article>`;
  }
  return `<details class="story-fold story-planner" data-details-key="story-planner" data-planner>
    <summary>智能身份配置 · ${game.players.filter(p => !isTravellerPlayer(p)).length} 名常驻玩家</summary>
    <p>支持 5–15 人。按标准人数和已收录的人数增减（外来者、爪牙、恶魔）筛选。身份覆盖、相克及其他特殊组合请人工复核。</p>
    <div class="story-plan-pool">
      <label>指定（多选）<select multiple data-required>${options(plan.required)}</select></label>
      <label>排除（多选）<select multiple data-excluded>${options(plan.excluded, roles.filter(r => isRandomAssignableRole(r) || isCoveringRole(r)))}</select></label>
    </div>
    <button type="button" class="primary-link" data-notes-action="plan-generate">生成候选</button>
    ${plan.saved ? card(plan.saved, "saved") : ""}
    ${plan.candidates?.length === 0 ? "<p>未找到候选，请检查人数、指定与排除冲突或调整角色池后重试。</p>" : ""}
    ${(plan.candidates || []).map(card).join("")}
  </details>`;
}



// One cell for each type: 「5 / 5」. What a cell has no room for is said in a line under them.
function renderSetupCounts(setup, hasRoles) {
  const unclear = hasRoles ? setup.filter((item) => !item.ok && item.expected.length !== 1) : [];
  return `
    <ul class="story-setup-counts" aria-label="阵容人数">
      ${setup.map((item) => `
        <li class="${item.ok ? "is-ok" : "is-warn"}" data-type="${item.type}">
          <strong>${item.ok ? "" : "! "}${item.expected.length === 1 ? `${item.actual} / ${item.expected[0]}` : item.actual}</strong>
          <span>${escapeHtml(item.label)}</span>
        </li>`).join("")}
    </ul>
    ${unclear.length ? `<p class="story-setup-problem">${unclear.map((item) => `! ${escapeHtml(item.label)} ${formatCount(item)}`).join("，")}</p>` : ""}
  `;
}

const renderBluffs = (storyteller) => `
  <section class="story-setup-section">
    <h3>恶魔伪装</h3>
    <div class="story-bluffs">
      ${Array.from({ length: 3 }, (_, index) => `
        <input
          list="roleNameList"
          data-storyteller-bluff="${index}"
          value="${escapeHtml(storyteller.bluffs[index] || "")}"
          placeholder="伪装 ${index + 1}"
          aria-label="恶魔伪装 ${index + 1}"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
        />
      `).join("")}
    </div>
  </section>
`;

// 占卜师的干扰项: the reminder marker of that name, on one seat at a time. It can be put on in the seat's fields as well.
const renderHerrings = (game) => getHerringMarkers(game).map(({ marker, role }) => {
  const holder = game.players.find((player) => splitMarkers(player.storytellerNotes).includes(marker));
  return `
    <label class="notes-menu-row story-herring">
      <span>${escapeHtml(role.name)}的${escapeHtml(marker)}</span>
      <select data-story-herring="${escapeHtml(marker)}" data-focus-key="story-herring:${escapeHtml(marker)}">
        <option value="">未选</option>
        ${game.players.map((player) => `<option value="${escapeHtml(player.id)}"${player === holder ? " selected" : ""}>${player.seat} 号${player.trueRole ? ` ${escapeHtml(player.trueRole)}` : ""}</option>`).join("")}
      </select>
    </label>
  `;
}).join("");

export const renderSetupNotes = (game) => `
  <label class="note-field story-notes">
    <span>开局备注</span>
    <textarea
      data-storyteller-field="setupNotes"
      rows="3"
      placeholder="酒鬼以为什么身份、红鲱鱼、特殊配置、第一天要记的裁量"
    >${escapeHtml(getStorytellerState(game).setupNotes)}</textarea>
  </label>
`;

/** What is above the seats while the characters are being given out: how many of each type, and how to go about it. */
export function renderSetupTop(game) {
  return `
    ${renderSetupCounts(getStorytellerSetupSummary(game), countAssigned(game) > 0)}
    <div class="story-setup-hint">
      <p>随机分配，或点下面的座位逐个选身份。</p>
      <button type="button" class="notes-text-button" data-notes-action="clear-assignments">清空</button>
    </div>
  `;
}

/** And below them: what to choose, to check and to place by hand. */
export function renderSetupControls(game) {
  const storyteller = getStorytellerState(game);
  return `
    ${renderBluffs(storyteller)}
    ${renderHerrings(game)}
    ${renderStorytellerSetupChecklist(game, storyteller, getStorytellerSetupSummary(game))}
    ${renderStorytellerSetupAlerts(game)}
    ${renderPlanner(game)}
  `;
}

/** The setup once the game is under way: one line, with what is still wrong about it. */
export function renderSetupFold(game) {
  const setup = getStorytellerSetupSummary(game);
  const problems = getSetupProblems(game, setup);
  return `
    <details class="story-fold story-setup-fold" data-details-key="story-setup">
      <summary>
        <strong>开局配置</strong>
        ${problems.length
          ? problems.map((text) => `<span class="is-warn">! ${escapeHtml(text)}</span>`).join("")
          : `<span>${escapeHtml(setup.map((item) => `${item.label} ${item.actual}`).join("，"))}</span>`}
      </summary>
      <div class="story-setup-fold-body">
        ${renderSetupCounts(setup, countAssigned(game) > 0)}
        <div class="story-setup-again">
          <button type="button" class="secondary-link" data-notes-action="random-assign-roles">随机分配</button>
          <button type="button" class="secondary-link" data-notes-action="clear-assignments">清空</button>
        </div>
        ${renderSetupControls(game)}
      </div>
    </details>
  `;
}
