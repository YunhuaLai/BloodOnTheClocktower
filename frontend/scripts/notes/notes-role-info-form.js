import {
  findRoleInfoRecord,
  formatRoleInfoPhaseLabel,
  getAbilityPhasePlan,
  getGamePhase,
  getUpcomingNight,
  isPhased,
  isRoleInfoEntryFilled,
  listPlanPhases,
  migrateEntryAliases,
  phaseOrderIndex,
  sortRoleInfoRecords,
} from "./notes-role-info-records.js";
import { getAbilityTimingText, getRoleInfoNode, getRoleInfoSectionLabel } from "./notes-role-info.js";
import { isSameGameRole } from "../notes-claims.js";

// Shared form model for role ability records. Pure: takes ability data + records + context and returns
// rows grouped by phase with cell descriptors. The detail panel, overview editor, storyteller night
// record and acquired-ability records all render from this model and differ only in density/styling.

const deadStatuses = ["night-dead", "executed"];
const repeatableModes = ["sequence", "variable"];

function getVisibleSections(abilityData) {
  return ["target", "result"]
    .map((key) => ({ key, ...getRoleInfoNode(abilityData, key), label: getRoleInfoSectionLabel(key, abilityData) }))
    .filter((section) => section.repeatMode !== "none" && section.fields.length);
}

function phaseKey(phase) {
  return `${phase.phaseType}:${phase.phaseNumber}`;
}

function recordHasData(record) {
  return [...(record?.targetEntries || []), ...(record?.resultEntries || [])].some(isRoleInfoEntryFilled);
}

function getUnphasedLabel(abilityData) {
  return (abilityData?.abilityMeta?.eventTiming && getAbilityTimingText(abilityData.abilityMeta)) || "阶段未知";
}

export function getRoleInfoPhaseRowLabel(phaseType, phaseNumber, entryIndex = 0, abilityData = null) {
  const base = isPhased(phaseType) ? formatRoleInfoPhaseLabel(phaseType, phaseNumber) : getUnphasedLabel(abilityData);
  return entryIndex > 0 ? `${base} · ${entryIndex + 1}` : base;
}

function getDeathPhase(player, game) {
  const current = getGamePhase(game);
  if (player?.status === "night-dead" && current.phaseType === "day") {
    return { phaseType: "night", phaseNumber: current.phaseNumber };
  }
  return current;
}

/**
 * The 首个夜晚 of a true role that came into play after the first night, 0 for any other. newRoleNight stays on the
 * player when newRoleFirstNight is cleared at dawn; games saved before it have only the mark.
 */
function getEntryNight(player, game) {
  if (player?.claim && player.trueRole && !isSameGameRole(player.claim, player.trueRole, game)) return 0;
  return Number(player?.newRoleNight) || (player?.newRoleFirstNight ? getUpcomingNight(game) : 0);
}

/**
 * Build rows from a list of phases and their records.
 * options.minEntries(phase) -> minimum entries rendered for that phase.
 * options.entryNight -> a later night that is the role's own first one (see getEntryNight).
 */
function buildRows({ abilityData, sections, phases, records, game, minEntries, entryNight = 0 }) {
  const current = getGamePhase(game);
  const hasRepeatable = sections.some((section) => repeatableModes.includes(section.repeatMode));
  // A single-row ("once") section next to a repeatable one is shown on one row only (shared result).
  const onceSectionRow = {};
  sections.forEach((section) => {
    if (section.repeatMode !== "once" || !hasRepeatable) return;
    const holder = sortRoleInfoRecords(records).find((record) =>
      (record[`${section.key}Entries`] || []).some(isRoleInfoEntryFilled),
    );
    onceSectionRow[section.key] = holder ? `${phaseKey(holder)}#0` : null;
  });

  const rows = [];
  const controller = sections.find((section) => section.key === "result")?.fields.find((field) => field.controlsRole);
  const skip = sections.find((section) => section.key === "target")?.fields.find((field) => field.phaseExclusive);
  phases.forEach((phase) => {
    const isEntryNight = phase.phaseType === "night" && phase.phaseNumber > 1 && phase.phaseNumber === entryNight;
    const record = findRoleInfoRecord({ records }, phase.phaseType, phase.phaseNumber);
    const choice = controller && record?.resultEntries?.[0]?.[controller.key];
    const previous = skip && phase.phaseNumber > 1 && findRoleInfoRecord({ records }, phase.phaseType, phase.phaseNumber - 1);
    const triple = !!previous && previous.targetEntries?.[0]?.[skip.key] === "yes";
    const entryCount = Math.max(
      record?.targetEntries?.length || 0,
      record?.resultEntries?.length || 0,
      triple ? 3 : minEntries(phase),
    );
    for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
      const rowKey = `${phaseKey(phase)}#${entryIndex}`;
      const cells = [];
      sections.forEach((section) => {
        if (section.key in onceSectionRow) {
          if (onceSectionRow[section.key] === null) onceSectionRow[section.key] = rowKey;
          if (onceSectionRow[section.key] !== rowKey) return;
        }
        const entry = migrateEntryAliases(record?.[`${section.key}Entries`]?.[entryIndex], section.fields);
        section.fields.forEach((field) => {
          const filled = String(entry[field.key] ?? "").trim();
          if (!filled && (field.legacyOnly || (field.nightScope === "first" && phase.phaseNumber > 1 && !isEntryNight) ||
              (field.nightScope === "later" && phase.phaseType === "night" && phase.phaseNumber === 1) ||
              (field.phaseExclusive && (entryIndex > 0 || entryCount > 1)))) return;
          // 「每个夜晚*」 only leaves out the first night of the game, so a role may do both on the night it comes in.
          // Left blank, that part is not missing and does not hold back what the player is told.
          if (isEntryNight && !filled && field.nightScope === "later") {
            field = { ...field, required: false, told: undefined };
          }
          if (field.roleTypesByChoice?.[choice]) {
            field = { ...field, roleTypes: field.roleTypesByChoice[choice] };
          }
          if (field.distinctGroup) {
            const excludedSeats = (record?.[section.key + "Entries"] || []).flatMap((other, i) =>
              section.fields.filter((f) => f.distinctGroup === field.distinctGroup && (i !== entryIndex || f.key !== field.key))
                .map((f) => String(other?.[f.key] ?? "")).filter(Boolean));
            field = { ...field, excludedSeats };
          }
          cells.push({ section: section.key, field, value: entry[field.key] ?? "" });
        });
      });
      if (controller) cells.sort((a, b) => Number(!!b.field.controlsRole) - Number(!!a.field.controlsRole));
      rows.push({
        key: rowKey,
        ...(skip ? { minTargets: triple ? 3 : 1 } : {}),
        ...(controller ? { roleChoice: choice } : {}),
        phaseType: phase.phaseType,
        phaseNumber: phase.phaseNumber,
        entryIndex,
        label: getRoleInfoPhaseRowLabel(phase.phaseType, phase.phaseNumber, entryIndex, abilityData) +
          (triple && !entryIndex ? " · 上次未选，今晚选三人" : ""),
        isCurrent: phase.phaseType === current.phaseType && phase.phaseNumber === current.phaseNumber,
        cells,
      });
    }
  });
  return rows;
}

/**
 * Greyed placeholder shown instead of input rows before the ability can be recorded.
 * { phaseType, phaseNumber, label, text }; phaseType is "" when the next chance is not a known phase.
 * It never carries inputs, so nothing can be entered for a future phase.
 */
function getPendingRow(plan, alive, game) {
  if (plan.kind === "death") {
    return { phaseType: "", phaseNumber: 0, label: "死亡后", text: "死亡后可录入" };
  }

  if (plan.kind === "recurring" && !alive) {
    return { phaseType: "", phaseNumber: 0, label: "已死亡", text: "已死亡，不再自动新增" };
  }

  if (plan.phaseType && !listPlanPhases(plan, game).length) {
    const label = formatRoleInfoPhaseLabel(plan.phaseType, plan.firstNumber);
    return { phaseType: plan.phaseType, phaseNumber: plan.firstNumber, label, text: `${label}起可录入` };
  }

  return { phaseType: "", phaseNumber: 0, label: "未到", text: "未到记录时机" };
}

/** An every-night ability with something of its own on the first night (笔仙): that part can be filled in after death too. */
function hasFirstNightPart(sections) {
  return sections.some((section) => section.fields.some((field) => field.nightScope === "first" && !field.legacyOnly));
}

function samePhase(left, right) {
  return Boolean(left && right) && left.phaseType === right.phaseType && Number(left.phaseNumber) === Number(right.phaseNumber);
}

/**
 * Phase shown for an unused once-per-game ability: the phase picked in the row's phase picker, else the phase of
 * a draft record being edited, else the latest phase the ability could have been used in.
 */
export function pickOncePhase(eligible, records, preferred = null) {
  const isEligible = (phase) => eligible.some((item) => samePhase(item, phase));
  if (isEligible(preferred)) {
    return { phaseType: preferred.phaseType, phaseNumber: Number(preferred.phaseNumber) };
  }
  const draft = [...records].reverse().find(isEligible);
  if (draft) {
    return { phaseType: draft.phaseType, phaseNumber: draft.phaseNumber };
  }
  return eligible[eligible.length - 1] || null;
}

function sortPhases(phases) {
  const unique = new Map();
  phases.forEach((phase) => unique.set(phaseKey(phase), phase));
  return [...unique.values()].sort(
    (left, right) => phaseOrderIndex(left.phaseType, left.phaseNumber) - phaseOrderIndex(right.phaseType, right.phaseNumber),
  );
}

function buildActions(sections, rows, target, perPhaseMax, minimum) {
  const repeatable = sections.filter((section) => repeatableModes.includes(section.repeatMode));
  if (!repeatable.length || perPhaseMax <= 1 || !target) {
    return null;
  }
  const count = rows.filter((row) => row.phaseType === target.phaseType && row.phaseNumber === target.phaseNumber).length;
  return {
    phaseType: target.phaseType,
    phaseNumber: target.phaseNumber,
    section: repeatable[0].key,
    canAdd: count < perPhaseMax && !rows.some(row => samePhase(row, target) && row.roleChoice === "demon"),
    canRemove: count > minimum,
  };
}

/**
 * Main role ability form.
 * @param {object} params
 * @param {object} params.abilityData role abilityData
 * @param {object} params.roleInfo v3 roleInfo ({ records })
 * @param {object} params.player player (status is used for death-dependent rows, newRoleNight for a role that came in later)
 * @param {object} params.game { phaseType, phaseNumber }
 * @param {"all"|"current"} [params.scope] "current" only shows the current phase (storyteller night)
 * @param {object} [params.oncePhase] phase picked for an unused once-per-game ability ({ phaseType, phaseNumber })
 * @param {boolean} [params.afterDeath] the ability goes on after death (role.notesRules.afterDeath): the later nights are listed too
 */
export function buildRoleInfoForm({ abilityData, roleInfo, player, game, scope = "all", oncePhase = null, afterDeath = false }) {
  const sections = getVisibleSections(abilityData);
  const plan = getAbilityPhasePlan(abilityData?.abilityMeta);
  const current = getGamePhase(game);
  const records = sortRoleInfoRecords(Array.isArray(roleInfo?.records) ? roleInfo.records : []);
  const entryNight = getEntryNight(player, game);
  const alive = !deadStatuses.includes(player?.status);
  const anyFilled = records.some(recordHasData);
  const perPhaseMax = plan.kind === "untimed" || sections.some((section) => section.repeatMode === "variable") ? 99 : 1;
  const model = { plan, sections, rows: [], actions: null, emptyReason: "", pending: null };

  if (!sections.length) {
    return model;
  }

  let phases = [];
  let phaseChoices = [];
  if (scope === "current") {
    phases = [current];
  } else if (plan.kind === "once") {
    // Once per game: one row, never a row per past phase. Before use it sits on the latest chance; a phase
    // picker on the row moves it (or the used record) to the phase the ability was actually used in.
    phaseChoices = listPlanPhases(plan, game);
    phases = records.filter(recordHasData).map((record) => ({ phaseType: record.phaseType, phaseNumber: record.phaseNumber }));
    if (!anyFilled) {
      const chosen = pickOncePhase(phaseChoices, records, oncePhase);
      if (chosen) phases.push(chosen);
    }
  } else {
    phases = records.map((record) => ({ phaseType: record.phaseType, phaseNumber: record.phaseNumber }));
    if (plan.kind === "recurring" && (alive || afterDeath)) {
      phases.push(...listPlanPhases(plan, game));
    } else if (plan.kind === "fixed" || (plan.kind === "recurring" && hasFirstNightPart(sections))) {
      phases.push(...listPlanPhases({ ...plan, kind: "fixed" }, game));
      const entry = { phaseType: "night", phaseNumber: entryNight };
      if (plan.phaseType === "night" && entryNight > 1 && phaseOrderIndex("night", entryNight) <= phaseOrderIndex(current.phaseType, current.phaseNumber)) {
        phases.push(entry);
      }
    } else if (plan.kind === "death" && !alive && !anyFilled) {
      phases.push(getDeathPhase(player, game));
    } else if (plan.kind === "untimed") {
      phases.push(current);
    }
  }
  phases = sortPhases(phases);

  model.rows = buildRows({
    abilityData,
    sections,
    phases,
    records,
    game,
    minEntries: () => 1,
    entryNight,
  });

  // A picker is only useful with somewhere to move to (or to give a migrated record of unknown phase a phase).
  if (phaseChoices.length) {
    model.rows.forEach((row) => {
      const unknown = !isPhased(row.phaseType);
      if (phaseChoices.length > 1 || unknown || !phaseChoices.some((phase) => samePhase(phase, row))) {
        row.phaseChoices = phaseChoices;
      }
    });
  }

  if (!model.rows.length) {
    if (plan.kind === "death") {
      model.emptyReason = "死亡后可录入。";
    } else if (plan.kind === "recurring" && !alive && !afterDeath) {
      model.emptyReason = "已死亡，不再自动新增。";
    } else {
      model.emptyReason = "未到记录时机。";
    }
    model.pending = getPendingRow(plan, alive || afterDeath, game);
  }

  const lastPhased = [...model.rows].reverse().find((row) => isPhased(row.phaseType));
  const actionPhase = scope === "current" || plan.kind === "untimed" ? current : lastPhased;
  model.actions = buildActions(sections, model.rows, actionPhase, perPhaseMax, 1);
  if (model.actions) {
    const activeRows = model.rows.filter((row) => samePhase(row, actionPhase));
    const cells = activeRows.flatMap((row) => row.cells);
    if (activeRows[0]?.minTargets) {
      model.actions.canAdd = activeRows.length < 3;
      model.actions.canRemove = activeRows.length > activeRows[0].minTargets;
    }
    if (cells.some(({ field, value }) => field.phaseExclusive && value === "yes")) model.actions.canAdd = false;
  }
  return model;
}

/**
 * One acquired-ability record (a single phase). Any night can be the first one with the ability. record = { phaseType, phaseNumber, roleInfo: { targetEntries, resultEntries } }.
 */
export function buildAcquiredRecordForm({ abilityData, record, game }) {
  const sections = getVisibleSections(abilityData);
  const phase = { phaseType: record.phaseType, phaseNumber: Number(record.phaseNumber) };
  const phaseRecord = {
    ...phase,
    targetEntries: record.roleInfo?.targetEntries || [],
    resultEntries: record.roleInfo?.resultEntries || [],
  };
  const minimum = Math.max(
    1,
    ...sections.map((section) =>
      repeatableModes.includes(section.repeatMode) ? 1 : Math.max(section.defaultRows || 0, 1),
    ),
  );
  const rows = sections.length
    ? buildRows({ abilityData, sections, phases: [phase], records: [phaseRecord], game, minEntries: () => minimum, entryNight: phase.phaseNumber })
    : [];
  return {
    plan: getAbilityPhasePlan(abilityData?.abilityMeta),
    sections,
    rows,
    actions: buildActions(sections, rows, phase, 99, minimum),
    emptyReason: "",
    pending: null,
  };
}

export { recordHasData };
