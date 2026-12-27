import { getGameScript } from "../notes-claims.js";
import { typeLabels } from "../state.js";
import { escapeHtml } from "../utils.js";
import { getPlayerLabel } from "./notes-core.js";
import { asOverlayRole, findOverlayRole } from "./notes-overlay-role.js";
import { getRoleInfoPhaseRowLabel } from "./notes-role-info-form.js";
import { ensureRoleInfoMatchesClaim, formatRoleInfoPairText, formatRoleInfoRowTexts, getRoleInfoNode, getRoleInfoRows } from "./notes-role-info.js";
import { getRoleByLooseName } from "./notes-storyteller-actions.js";
import { getStepHint, getStepNote, renderNightRecord } from "./notes-storyteller-guide.js";
import { getNightOrderRoles } from "./notes-storyteller-night-order.js";
import { getStorytellerState } from "./notes-storyteller-setup-render.js";

// The night as a list to look through, and what the players have been told so far. At night the guide is the one place to
// record (notes-storyteller-guide.js): it walks the same roles as this list, which stays for the day (abilities used by
// day, tonight's order), for a game without assigned roles and for one that is over.

function getStorytellerRole(player, game) {
  return getRoleByLooseName(player?.trueRole, game);
}

function getStorytellerRoleInfoSubject(player) {
  return {
    ...player,
    claim: player.trueRole,
  };
}

function getPlayerChoicePrompt(role, abilityData) {
  const targetNode = getRoleInfoNode(abilityData, "target");
  const meta = abilityData?.abilityMeta || {};
  if (!targetNode.fields.length) {
    return "无需玩家主动选择，按角色能力处理。";
  }

  const firstField = targetNode.fields[0];
  if (["seat", "player", "number"].includes(firstField.type)) {
    return meta.drivenBy === "player" || meta.activationMode === "active"
      ? "问号码。"
      : "记录目标号码。";
  }

  return meta.drivenBy === "player" || meta.activationMode === "active"
    ? `问${firstField.label || "目标"}。`
    : `记录${firstField.label || "目标"}。`;
}

function renderStorytellerNightRecord(item, game, reminder) {
  if (!item.player) {
    return `<p class="story-night-detail-hint">${escapeHtml(reminder || item.role.ability || "按角色能力处理。")}</p>`;
  }

  return `
    <div class="story-night-detail" data-player-id="${escapeHtml(item.player.id)}" data-role-id="${escapeHtml(item.role.id)}">
      ${getStepHint(item) ? `<p class="story-step-hint">${escapeHtml(getStepHint(item))}</p>` : ""}
      <p class="story-night-detail-hint">${escapeHtml(getPlayerChoicePrompt(item.role, item.role.abilityData || null))}</p>
      <p class="story-night-detail-reminder">${escapeHtml(reminder || item.role.ability || "按角色能力处理。")}</p>
      ${renderNightRecord(item, game)}
    </div>
  `;
}

function getStorytellerInfoRecords(game) {
  return game.players.flatMap((player) => {
    const role = getStorytellerRole(player, game);
    const overlayRole = findOverlayRole(player, (name) => getRoleByLooseName(name, game));
    return [
      { player, role, subject: getStorytellerRoleInfoSubject(player) },
      ...(overlayRole ? [{ player, role: overlayRole, subject: asOverlayRole(player, overlayRole) }] : []),
    ];
  }).flatMap(({ player, role, subject }) => {
    if (!role?.abilityData?.abilityMeta?.recordable) {
      return [];
    }

    const roleInfo = ensureRoleInfoMatchesClaim(subject, game);
    const records = [];

    getRoleInfoRows(roleInfo).forEach((row) => {
      const { targetText, resultText } = formatRoleInfoRowTexts(row.target, row.result, role.abilityData);
      const text = formatRoleInfoPairText(targetText, resultText, { target: "选择", result: "告知" });
      if (!text) {
        return;
      }

      records.push({
        id: `${player.id}-${row.phaseType || "x"}${row.phaseNumber}-${row.entryIndex}`,
        player,
        role,
        phaseLabel: getRoleInfoPhaseRowLabel(row.phaseType, row.phaseNumber, row.entryIndex, role.abilityData),
        text,
      });
    });

    return records;
  });
}


export const renderOrderEstimate = (game) => (getGameScript(game)?.nightOrderEstimated
  ? '<p class="notes-setup-script-status notes-setup-script-status--warn">夜序为推算结果，请按原剧本核对后唤醒玩家。</p>'
  : "");

function renderNightItem(item, game, index) {
  const reminder = item.useFirstNightAction ? item.firstReminder || item.otherReminder : item.otherReminder;
  const label = item.player ? getPlayerLabel(item.player, game) : typeLabels[item.role.type];
  return `
    <li>
      <details class="story-night-item${item.dormantReason ? " is-dormant" : ""}" data-type="${escapeHtml(item.role.type)}" data-details-key="${escapeHtml(`story-night:${item.player?.id || ""}:${item.role.id}`)}">
        <summary>
          <b>${index + 1}</b>
          <strong>${escapeHtml(item.role.name)}</strong>
          <span>${escapeHtml(label)}${getStepNote(item) ? `，${escapeHtml(getStepNote(item))}` : ""}${item.newRoleFirstNight ? "，新入场" : ""}${
            item.dormantReason ? ` <em class="story-night-dormant">${escapeHtml(item.dormantReason)}</em>` : ""
          }</span>
        </summary>
        ${renderStorytellerNightRecord(item, game, reminder)}
      </details>
    </li>
  `;
}

export function renderNightList(game) {
  const roles = getNightOrderRoles(game);
  const title = game.endedAt ? "夜晚的顺序" : game.phaseNumber <= 1 && game.phaseType === "night" ? "首夜的顺序" : "今晚的顺序";
  return `
    <section class="story-section story-night-order">
      <h2>${title}</h2>
      ${renderOrderEstimate(game)}
      ${roles.length
        ? `<ol class="story-night-list">${roles.map((item, index) => renderNightItem(item, game, index)).join("")}</ol>`
        : `<p class="story-empty">暂无夜晚提醒。</p>`}
    </section>
  `;
}

export function renderToldRecords(game) {
  const records = getStorytellerInfoRecords(game);
  return `
    <section class="story-section story-told">
      <h2>已告知记录</h2>
      ${records.length
        ? `<ul class="story-info-records">
            ${records.map((record) => `
              <li>
                <strong>${record.player.seat}号 ${escapeHtml(record.role.name)}</strong>
                <span>${escapeHtml(`${record.phaseLabel}：${record.text}`)}</span>
              </li>
            `).join("")}
          </ul>`
        : `<p class="story-empty">暂无告知记录。</p>`}
      <label class="note-field story-notes">
        <span>补充记录</span>
        <textarea
          data-storyteller-field="publicNotes"
          rows="3"
          placeholder="已告知信息、提醒、待核对答案"
        >${escapeHtml(getStorytellerState(game).publicNotes)}</textarea>
      </label>
    </section>
  `;
}
