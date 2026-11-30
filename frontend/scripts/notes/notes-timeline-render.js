import { countAliveForDay, getDayAliveCount, getDayRecord, normalizeAliveCount, resolveAutomaticDayExecution, resolveDayExecution } from "./notes-day-records.js";
import { phaseTypeOptions, state, timelineTypeOptions } from "../state.js";
import { escapeHtml, getOptionLabel, renderSelectOptions } from "../utils.js";
import { formatPhaseLabel, getPlayerLabel } from "./notes-core.js";
import { cloneSuspectedRoles } from "../notes-state.js";
import { renderBeyondWorldlineAnalysis } from "./notes-worldline-analysis.js";

function getTimelineTypeLabel(value) {
  return getOptionLabel(timelineTypeOptions, value);
}

function formatTimelineTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function renderSeatOptions(game, selectedSeat, emptyLabel = "未选择") {
  return [
    `<option value="">${escapeHtml(emptyLabel)}</option>`,
    ...game.players.map((player) => {
      const seat = String(player.seat);
      return `<option value="${seat}"${seat === String(selectedSeat || "") ? " selected" : ""}>${escapeHtml(getPlayerLabel(player, game))}</option>`;
    }),
  ].join("");
}

function renderVoterGrid(game, nomination, dayNumber) {
  const voterSeats = new Set((nomination.voterSeats || []).map(String));

  return `
    <div class="notes-voter-grid" role="group" aria-label="记录投票玩家">
      ${game.players
        .map((player) => {
          const seat = String(player.seat);
          return `
            <label class="notes-voter-chip${voterSeats.has(seat) ? " is-checked" : ""}">
              <input
                type="checkbox"
                data-day-number="${dayNumber}"
                data-nomination-id="${escapeHtml(nomination.id)}"
                data-voter-seat="${seat}"
                ${voterSeats.has(seat) ? "checked" : ""}
              />
              <span>${seat}</span>
            </label>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderNominationRow(game, record, nomination, index) {
  const voteCount = (nomination.voterSeats || []).length;

  return `
    <article class="notes-nomination-row">
      <div class="notes-nomination-row-head">
        <strong>提名 ${index + 1}</strong>
        <span>${voteCount} 票</span>
      </div>
      <div class="notes-nomination-fields">
        <label class="note-field">
          <span>发起提名</span>
          <select
            data-day-number="${record.dayNumber}"
            data-nomination-id="${escapeHtml(nomination.id)}"
            data-nomination-field="nominatorSeat"
          >
            ${renderSeatOptions(game, nomination.nominatorSeat, "谁提的")}
          </select>
        </label>
        <label class="note-field">
          <span>被提名</span>
          <select
            data-day-number="${record.dayNumber}"
            data-nomination-id="${escapeHtml(nomination.id)}"
            data-nomination-field="nomineeSeat"
          >
            ${renderSeatOptions(game, nomination.nomineeSeat, "提谁")}
          </select>
        </label>
      </div>
      <div class="notes-nomination-votes">
        <span>投票</span>
        ${renderVoterGrid(game, nomination, record.dayNumber)}
      </div>
      <button
        type="button"
        class="note-icon-button"
        data-notes-action="delete-nomination"
        data-day-number="${record.dayNumber}"
        data-nomination-id="${escapeHtml(nomination.id)}"
      >删除提名</button>
    </article>
  `;
}

function formatSeatLabel(seat) {
  return seat ? `${seat}号` : "未填";
}

function formatVoterSeats(voterSeats) {
  const seats = Array.isArray(voterSeats) ? voterSeats : [];
  return seats.length ? seats.map((seat) => `${seat}号`).join("、") : "无人投票";
}

function formatNominationSummary(nomination) {
  const voteCount = (nomination.voterSeats || []).length;
  return `${formatSeatLabel(nomination.nominatorSeat)}提名${formatSeatLabel(nomination.nomineeSeat)}；${formatVoterSeats(nomination.voterSeats)}（${voteCount}票）`;
}

function formatExecutionResult(result) {
  if (!result.seat) {
    return result.tied ? `平票（${result.votes} 票），无人处决` : "无人处决";
  }

  const suffix = result.mode === "auto" ? `（${result.votes} 票）` : "（手动）";
  return `${result.seat}号${suffix}`;
}

function renderExecutionOverride(game, record) {
  const result = resolveDayExecution(game, record);
  const autoResult = resolveAutomaticDayExecution(game, record);

  return `
    <div class="notes-execution-control">
      <div>
        <span>处决结果</span>
        <strong>${escapeHtml(formatExecutionResult(result))}</strong>
        <small>${getDayAliveCount(game, record.dayNumber, record)} 人存活，票数门槛 ${result.threshold}；自动结算：${escapeHtml(formatExecutionResult(autoResult))}</small>
        ${
          result.seat
            ? `<label class="note-checkbox notes-execution-survived">
                <input type="checkbox" data-day-executed-survived="${record.dayNumber}"${record.executedSurvived ? " checked" : ""} />
                <span>被处决者未死亡（僵怖、和平主义者等）</span>
              </label>`
            : ""
        }
      </div>
      <div class="notes-execution-inputs">
      ${renderDayAliveCountSelect(game, record)}
      <label class="note-field">
        <span>手动更改</span>
        <select data-day-execution-override="${record.dayNumber}">
          <option value=""${record.executionOverride ? "" : " selected"}>使用自动结算</option>
          <option value="none"${record.executionOverride === "none" ? " selected" : ""}>无人处决</option>
          ${game.players
            .map((player) => {
              const seat = String(player.seat);
              return `<option value="${seat}"${record.executionOverride === seat ? " selected" : ""}>${escapeHtml(getPlayerLabel(player, game))}</option>`;
            })
            .join("")}
        </select>
      </label>
      </div>
    </div>
  `;
}

function renderDayAliveCountSelect(game, record) {
  const frozen = normalizeAliveCount(record.aliveCount);
  const maxCount = Math.max(game.players.length, frozen || 0);
  const counts = Array.from({ length: maxCount }, (_, index) => index + 1);

  return `
    <label class="note-field">
      <span>当天存活人数</span>
      <select data-day-alive-count="${record.dayNumber}">
        <option value=""${frozen ? "" : " selected"}>按死亡记录（${countAliveForDay(game, record.dayNumber)} 人）</option>
        ${counts
          .map((count) => `<option value="${count}"${frozen === count ? " selected" : ""}>${count} 人</option>`)
          .join("")}
      </select>
    </label>
  `;
}

function renderPublicRecordSave(record) {
  const hasPublicDraft =
    record.nominations.some(
      (nomination) =>
        nomination.nominatorSeat ||
        nomination.nomineeSeat ||
        (nomination.voterSeats || []).length,
    ) || record.executionOverride;

  return `
    <div class="notes-public-record-save">
      <span>${
        record.publicRecordSavedAt
          ? "已写入当天白天末尾；再次保存会覆盖末尾摘要。"
          : "投票和处决会在点击保存后写入当天白天末尾。"
      }</span>
      <button
        type="button"
        class="secondary-link"
        data-notes-action="save-day-public-record"
        data-day-number="${record.dayNumber}"
        ${hasPublicDraft ? "" : "disabled"}
      >保存到白天末尾</button>
    </div>
  `;
}

function renderDayRecordPanel(game) {
  const dayNumber = game.phaseNumber || 1;
  const record = getDayRecord(game, dayNumber, true);
  const olderRecords = (game.dayRecords || [])
    .filter((item) => item.dayNumber !== dayNumber)
    .sort((left, right) => right.dayNumber - left.dayNumber);

  return `
    <section class="notes-detail-section notes-day-record-panel">
      <div class="notes-day-record-header">
        <div>
          <p class="eyebrow">第 ${dayNumber} 天公开行动</p>
          <h3>提名、投票与处决</h3>
        </div>
        <button
          type="button"
          class="primary-link"
          data-notes-action="add-nomination"
          data-day-number="${dayNumber}"
        >新增提名</button>
      </div>
      ${renderExecutionOverride(game, record)}
      ${renderPublicRecordSave(record)}
      <div class="notes-nomination-list">
        ${
          record.nominations.length
            ? record.nominations
                .map((nomination, index) => renderNominationRow(game, record, nomination, index))
                .join("")
            : `<div class="empty-state">暂无提名。</div>`
        }
      </div>
      ${
        olderRecords.length
          ? `
            <div class="notes-day-history">
              <h4>已记录的其他白天</h4>
              ${olderRecords
                .map((item) => {
                  const result = resolveDayExecution(game, item);
                  return `<span>第 ${item.dayNumber} 天：${item.nominations.length} 次提名，${escapeHtml(formatExecutionResult(result))}</span>`;
                })
                .join("")}
            </div>
          `
          : ""
      }
    </section>
  `;
}

function getStructuredTimelineItems(game, record) {
  const abilityItems = (record.abilityRecords || []).map((item) => ({
    id: item.id,
    phaseType: item.phaseType,
    order: item.order,
    title: `${item.seat}号 ${item.roleName}`,
    meta: item.source === "storyteller" ? "真技能" : "玩家记录",
    text: item.text,
  }));

  const publicItems = record.publicRecordSavedAt
    ? [
        {
          id: `${record.id}:public`,
          phaseType: "day",
          order: 99999,
          title: "投票与处决",
          meta: "白天末尾",
          text: [
            ...(record.nominations || []).map(formatNominationSummary),
            `处决结果：${formatExecutionResult(resolveDayExecution(game, record))}${record.executedSurvived && resolveDayExecution(game, record).seat ? "（未死亡）" : ""}`,
          ].join("；"),
        },
      ]
    : [];

  return [...abilityItems, ...publicItems].sort(
    (left, right) =>
      (left.phaseType === "night" ? 0 : 1) - (right.phaseType === "night" ? 0 : 1) ||
      left.order - right.order,
  );
}

function renderStructuredTimeline(game) {
  const records = (game.dayRecords || [])
    .map((record) => ({
      record,
      items: getStructuredTimelineItems(game, record),
    }))
    .filter((entry) => entry.items.length)
    .sort((left, right) => right.record.dayNumber - left.record.dayNumber);

  if (!records.length) {
    return "";
  }

  return `
    <section class="notes-structured-timeline">
      <div class="notes-structured-timeline-header">
        <p class="eyebrow">当天记录</p>
        <h3>按角色行动顺序整理</h3>
      </div>
      <div class="notes-day-record-list">
        ${records
          .map(
            ({ record, items }) => `
              <article class="notes-day-card">
                <h4>第 ${record.dayNumber} 天</h4>
                <div class="notes-day-card-items">
                  ${items
                    .map(
                      (item) => `
                        <div class="notes-day-card-item notes-day-card-item--${escapeHtml(item.phaseType)}">
                          <span>${escapeHtml(item.phaseType === "night" ? "夜晚" : "白天")}</span>
                          <div>
                            <strong>${escapeHtml(item.title)}</strong>
                            <small>${escapeHtml(item.meta)}</small>
                            <p>${escapeHtml(item.text)}</p>
                          </div>
                        </div>
                      `,
                    )
                    .join("")}
                </div>
              </article>
            `,
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderTimelineEntries(game) {
  if (!game.timeline.length) {
    return `<div class="empty-state">暂无时间线。</div>`;
  }

  return game.timeline
    .map(
      (entry) => `
        <article class="timeline-entry">
          <div class="timeline-entry-head">
            <strong>
              <span class="timeline-type timeline-type--${escapeHtml(entry.type)}">${escapeHtml(getTimelineTypeLabel(entry.type))}</span>
              ${escapeHtml(entry.phase)}
            </strong>
            <small>${escapeHtml(formatTimelineTime(entry.createdAt))}</small>
          </div>
          <p>${escapeHtml(entry.text)}</p>
          <button
            type="button"
            class="note-icon-button"
            data-notes-action="delete-timeline"
            data-entry-id="${escapeHtml(entry.id)}"
          >删除</button>
        </article>
      `,
    )
    .join("");
}

export function renderTimelineTab(game) {
  return `
    <section class="notes-panel">
      <div class="notes-panel-header">
        <div>
          <p class="eyebrow">时间线</p>
        </div>
      </div>

      <div class="notes-detail-section">
        <div class="notes-phase-row">
          <label class="note-field">
            <span>当前阶段</span>
            <select data-game-field="phaseType">
              ${renderSelectOptions(phaseTypeOptions, game.phaseType)}
            </select>
          </label>
          <label class="note-field">
            <span>轮次</span>
            <input
              type="number"
              min="1"
              max="99"
              step="1"
              data-game-field="phaseNumber"
              value="${game.phaseNumber}"
            />
          </label>
        </div>

        ${renderDayRecordPanel(game)}
        ${renderStructuredTimeline(game)}

        <div class="notes-timeline-compose">
          <label class="note-field">
            <span>记录类型</span>
            <select id="timelineType">
              ${renderSelectOptions(timelineTypeOptions, "info")}
            </select>
          </label>
          <label class="note-field note-field--wide">
            <span>内容</span>
            <textarea
              id="timelineText"
              rows="4"
              placeholder="2号提名7号；今晚死11号"
            ></textarea>
          </label>
          <button type="button" class="primary-link notes-timeline-submit" data-notes-action="add-timeline">
            记入 ${escapeHtml(formatPhaseLabel(game.phaseType, game.phaseNumber))}
          </button>
        </div>
      </div>

      <div class="timeline-list">
        ${renderTimelineEntries(game)}
      </div>
    </section>
  `;
}

// Roles believed to be in play without a seat. Edits save straight away (updateSuspectedRole /
// adjustSuspectedRoles call saveNotesState), so the tab they sit on does not matter.
function renderSuspectedRoles(game) {
  const records = cloneSuspectedRoles(game.suspectedRoles);

  return `
    <section class="notes-roleinfo-section notes-suspected-roles">
      <div class="notes-roleinfo-section-header">
        <strong>疑似存在角色</strong>
        <small>${records.length ? `${records.length} 条` : "可添加"}</small>
      </div>
      ${
        records.length
          ? `
            <div class="notes-suspected-role-list">
              ${records
                .map(
                  (record, index) => `
                    <div class="notes-suspected-role-row">
                      <span class="notes-roleinfo-index">${index + 1}</span>
                      <div class="notes-roleinfo-fields notes-suspected-role-fields">
                        <label class="notes-roleinfo-field">
                          <span>角色</span>
                          <input
                            value="${escapeHtml(record.role)}"
                            placeholder="投毒者、洗脑师、鹰身女妖"
                            list="roleNameList"
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck="false"
                            data-suspected-role-row="${index}"
                            data-suspected-role-field="role"
                          />
                        </label>
                        <label class="notes-roleinfo-field">
                          <span>线索</span>
                          <input
                            value="${escapeHtml(record.note)}"
                            placeholder="谁爆的，或为什么认为在场"
                            data-suspected-role-row="${index}"
                            data-suspected-role-field="note"
                          />
                        </label>
                      </div>
                    </div>
                  `,
                )
                .join("")}
            </div>
          `
          : `<div class="notes-roleinfo-empty">暂无疑似角色。</div>`
      }
      <div class="notes-roleinfo-actions">
        <button
          type="button"
          class="note-icon-button"
          data-notes-action="add-suspected-role"
        >+ 一条</button>
        <button
          type="button"
          class="note-icon-button"
          data-notes-action="remove-suspected-role"
          ${records.length ? "" : "disabled"}
        >- 末条</button>
      </div>
    </section>
  `;
}

export function renderInferenceTab(game) {
  return `
    <section class="notes-panel">
      <div class="notes-panel-header">
        <div>
          <p class="eyebrow">推理</p>
        </div>
      </div>

      ${renderBeyondWorldlineAnalysis(game)}
      ${renderSuspectedRoles(game)}

      <section class="notes-inference-memo">
        <div class="notes-roleinfo-section-header">
          <strong>我的备忘</strong>
          <small>手写，不参与自动分析</small>
        </div>
        <div class="notes-form-grid">
          <label class="note-field note-field--wide">
            <span>当前局面</span>
            <textarea
              data-inference-field="summary"
              rows="4"
              placeholder="现在最像什么局，哪些信息链已经站稳"
            >${escapeHtml(game.inference.summary)}</textarea>
          </label>
          <label class="note-field note-field--wide">
            <span>好人候选</span>
            <textarea
              data-inference-field="goodTeam"
              rows="4"
              placeholder="谁更像好，为什么"
            >${escapeHtml(game.inference.goodTeam)}</textarea>
          </label>
          <label class="note-field note-field--wide">
            <span>坏人候选</span>
            <textarea
              data-inference-field="evilTeam"
              rows="4"
              placeholder="恶魔/爪牙候选，关键矛盾"
            >${escapeHtml(game.inference.evilTeam)}</textarea>
          </label>
          <label class="note-field note-field--wide">
            <span>下一步</span>
            <textarea
              data-inference-field="plan"
              rows="4"
              placeholder="今天想问谁、想提谁、想验证什么"
            >${escapeHtml(game.inference.plan)}</textarea>
          </label>
        </div>
      </section>
    </section>
  `;
}
