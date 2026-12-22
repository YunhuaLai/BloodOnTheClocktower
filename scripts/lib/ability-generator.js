// Generate role abilityData (notes-page fields, timing, semantics, deduction) from the Chinese ability text.
//
// The text is read clause by clause: a sentence is split at 。；, a clause at ，：. A choice (选择…玩家 /
// 选择…角色 / 猜测 / 声明) or a piece of information (得知 / 会知道 / 查看) only counts when it is the role's own
// action, so 「任何…选择你的其他玩家」 or 「所有玩家都知道…」 add no field. Each learn clause is classified on its
// own object (the words after 得知), most specific shape first, and the results are merged.
//
// Used by manage-official-json.js (import) and sync-generated-ability-data.js (regenerate unreviewed roles).

const { applyAbilityTermMetadata } = require("./ability-term-metadata");
const { inferDeductionData } = require("./deduction-profile-inference");
const { ROLE_ABILITY_SOURCE_HASH_FIELDS, makeSourceAbilityHash } = require("./ability-review");
const { describeTargetSeat, planCleanup } = require("./ability-cleanup");
const { applySeatFilters, inferSeatFilters } = require("./seat-filter-inference");

// ---------------------------------------------------------------------------------------------------------------
// Text helpers

function stripBrackets(text) {
  return String(text || "").replace(/\[[^\]]*\]/g, "").trim();
}

function splitSentences(text) {
  // Parentheticals are side notes (（与之前不同）, （所有玩家都会得知前两名玩家是谁）), not the role's actions.
  return stripBrackets(text)
    .replace(/（[^）]*）|\([^)]*\)|【[^】]*】/g, "")
    .split(/[。；;！!？?\n]+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function splitClauses(sentence) {
  return String(sentence || "")
    .split(/[，,：:]+/)
    .map((clause) => clause.trim())
    .filter(Boolean);
}

/** Most seats or roles one row asks for one by one. */
const MAX_GROUP = 5;
const COUNT_WORDS = { 一: 1, 1: 1, 二: 2, 两: 2, 2: 2, 三: 3, 3: 3, 四: 4, 4: 4, 五: 5, 5: 5 };

/** Number in 「两名」「三个」「一位」 at the start of `text` (before the noun), 1 when none is given. */
function readCount(text) {
  const match = String(text || "").match(/([一二两三四五1-5])(?:名|个|位)/);
  return match ? COUNT_WORDS[match[1]] : 1;
}

/** 「一名或三名」「一到两名」「3-5名」「至多三名」: the largest number, and whether fewer is fine too. */
function readRange(text) {
  const words = [...String(text || "").matchAll(/([一二两三四五1-5])(?=(?:名|个|位)?(?:或|到|至|[-~～—]|名|个|位))/g)].map((match) => COUNT_WORDS[match[1]]);
  const isRange = /[一二两三四五1-5](?:名|个|位)?(?:或|到|至|[-~～—])[一二两三四五1-5](?:名|个|位)/.test(text);
  return { count: isRange ? Math.max(...words) : readCount(text), upTo: isRange || /至多|最多/.test(text) };
}

// ---------------------------------------------------------------------------------------------------------------
// When each clause applies

const FIRST_NIGHT_CLAUSE = /(?<!除|从)首个夜晚|首夜/;
const LATER_NIGHTS_CLAUSE = /(?:之后|随后|此后|以后|其后)的?每个?(?:夜晚|晚上?)|(?:夜晚|晚上?|夜晚时|晚上时)[*＊]|其(?:他|余)的?夜晚/;
const EACH_NIGHT_CLAUSE = /每个?(?:夜晚|晚上?)|每夜|前[二两三四五\d]个?(?:夜晚|晚上?)|(?:^|，)在?(?:夜晚|晚上)时?$/;
// 「如果他死亡」「在当晚你会得知」「在第3个夜晚」: after a first-night clause these speak of another moment. Only
// 当晚 in front of the verb is a time; 「得知当晚有多少名玩家…」 is still learnt on the first night.
const TRIGGER_CLAUSE =
  /^(?:每?当|在?(?:当晚|当夜))|(?:在|于)当晚|当晚(?:你|会|要|可以|得知|选择)|(?:如果|若)[^，]*(?:死亡|死于|死去|处决)|第[二三四五六七八九十\d]+(?:个|天)?(?:夜晚|晚|夜)|(?:你|他)死亡时|(?:你|他)在(?:夜晚|晚上)时?(?:死亡|死去)|的当[晚夜]$/;
const DAY_CLAUSE = /白天|白昼|黄昏|次日|明天/;

/**
 * When every clause of a sentence applies: "first" (首个夜晚), "later" (每个夜晚*, 之后的每个夜晚), "each" (每个夜晚),
 * "day" (白天…), "triggered" (如果他死亡… / 当晚…) or null (no time named). A time phrase holds until the end of the
 * sentence; 每个夜晚*，如果他在白天… stays a night.
 */
function readClauseTimes(clauses) {
  let time = null;
  return clauses.map((clause) => {
    if (FIRST_NIGHT_CLAUSE.test(clause)) time = "first";
    else if (LATER_NIGHTS_CLAUSE.test(clause)) time = "later";
    else if (EACH_NIGHT_CLAUSE.test(clause)) time = "each";
    else if (time === "each" || time === "later") return time;
    else if (DAY_CLAUSE.test(clause)) time = "day";
    else if (TRIGGER_CLAUSE.test(clause)) time = "triggered";
    return time;
  });
}

const LIMITED_TO_NIGHT = /每个?(?:夜晚|晚上?)[*＊]?限一次/;
const LIMITED_TO_DAY = /每个?(?:白天|天)限一次/;

/** 「前三个夜晚，你要选择…」「第三天夜晚结束时，…你得知…」: only on some nights, so a blank on another night is complete. */
const SOME_NIGHTS = /[前第][二两三四五六七八九十\d]+(?:个|天)?(?:夜晚|晚上?)/;

function isOnSomeNights(clauses, clauseIndex) {
  return clauses.slice(0, clauseIndex + 1).some((clause) => SOME_NIGHTS.test(clause) && !/以后|之后|每个/.test(clause));
}

/**
 * Per clause: is it limited to once per game? 「每个夜晚*，你会得知…，每局游戏限一次，你可以选择…」 only limits what
 * follows; a limit at the end or the start of the sentence covers all of it.
 */
function readLimits(sentence, clauses) {
  if (!isOncePerGameSentence(sentence)) return clauses.map(() => false);
  const at = clauses.findIndex((clause) => isOncePerGameSentence(clause));
  return clauses.map((clause, index) => at <= 0 || at === clauses.length - 1 || index >= at);
}

/** 「每局游戏限一次，…」: this sentence, not the whole ability, is limited to once per game. */
function isOncePerGameSentence(sentence) {
  return /限一次|每局(?:游戏)?(?:只能|仅)?一次/.test(sentence.replace(LIMITED_TO_NIGHT, "").replace(LIMITED_TO_DAY, ""));
}

const OWN_MODAL = /你们?(?:都|也|还|再|可能|就)?(?:要|可以|能|会|需要|必须|将)/;
const OWN_ACTOR_END = /你们?(?:都|也|还|再|可能|就)?(?:要|可以|能|会|需要|必须|将)?(?:再|秘密地?|公开地?|立即|同时)?$/;
// 「你和恶魔会得知」「你与兔弟分别得知」: you are one of the subjects.
const OWN_WITH_OTHERS = /你(?:和|与|及)[^，。]{1,8}?(?:都|分别|也)?(?:会|要|能|可以)?$/;
const OTHER_ACTOR = /玩家|恶魔|爪牙|镇民|外来者|旅行者|他|她|它|说书人|任何|有人|对方|其中|阵营|彼此|互相|所有|全部|其他/;

/** The words before a verb make it the role's own action (你要选择 / 选择… with no other subject). */
function isOwnAction(prefix) {
  // 「你不会死亡并会再次得知」: what does not happen ends at 并.
  prefix = prefix.replace(/不(?:会|能|可以)[^，并]*并且?/g, "");
  // 「被你选择的玩家」 is passive; 「你会被唤醒得知」 is still the role's own information.
  if (/被(?:你|他|她|他们)?$/.test(prefix) || /不(?:会|能|可以)|不$/.test(prefix)) return false;
  if (OWN_ACTOR_END.test(prefix) || OWN_WITH_OTHERS.test(prefix)) return true;
  // 「你能查看魔典并选择」: 你 is the subject unless someone else is named after it.
  // Objects of your own earlier verbs (拜访说书人以…, 选择一名玩家并…) are not subjects.
  const tail = prefix
    .slice(Math.max(prefix.lastIndexOf("你"), 0))
    .replace(/(?:拜访|询问|问|找|选择|欺骗|唤醒|告诉)[^并以且然来]*?(?:并且?|以|且|然后|来)/g, "")
    // 「你会从他的顺时针方向得知…」: where the information comes from is not a subject either.
    .replace(/从[^，。]*$/, "");
  if (OWN_MODAL.test(tail) && !OTHER_ACTOR.test(tail.replace(/^你们?/, ""))) return true;
  // 「落难少女会得知」: a modal verb right after someone other than 你.
  if (/(?:^|[^你])(?:都|也|就|则)?(?:会|要|可以|能|需要|必须)$/.test(prefix) && prefix.length > 1) return false;
  return !OTHER_ACTOR.test(prefix);
}

// A person: 玩家 / 旅行者, or 「一名…爪牙」 (名 counts people, so 一名存活的爪牙 is a player).
// 「选择他们之一」 picks one of the players named before (其中之一 can be a role as well).
const PERSON = /玩家|旅行者|[他她]们(?:之一|之?中的?一[名位])|其中一[名位]|[一二两三四五1-5]名[^，。]*?(?:爪牙|恶魔|镇民|外来者)(?!的?角色)/;

// ---------------------------------------------------------------------------------------------------------------
// Field builders

function baseField(key, type, label, extra = {}) {
  return {
    key,
    type,
    label,
    required: true,
    optionsSource: null,
    options: null,
    min: null,
    max: null,
    placeholder: null,
    ...extra,
  };
}

function seatField(key, label) {
  return baseField(key, "seat", label, { min: 1, max: 15 });
}

function roleField(key, label) {
  return baseField(key, "role", label, { optionsSource: "current_script_roles" });
}

function teamField(key, label) {
  return baseField(key, "team", label, { optionsSource: "teams" });
}

function characterTypeField(key, label) {
  return baseField(key, "character_type", label, { optionsSource: "character_types" });
}

function booleanField(key, label) {
  return baseField(key, "boolean", label, { optionsSource: "custom", options: ["yes", "no"] });
}

function numberField(key, label) {
  return baseField(key, "number", label, { min: 0, max: 15 });
}

function choiceField(key, label, options) {
  return baseField(key, "choice", label, { optionsSource: "custom", options });
}

function textField(key, label, placeholder) {
  return baseField(key, "text", label, { required: false, placeholder });
}

/** key -> type of every field this generator (or the regex importer before it) can write. */
const GENERATED_FIELD_TYPES = {
  seat: "seat",
  seat1: "seat",
  seat2: "seat",
  seat3: "seat",
  seat4: "seat",
  seat5: "seat",
  guess_seat: "seat",
  role: "role",
  role1: "role",
  role2: "role",
  role3: "role",
  role4: "role",
  role5: "role",
  guess_role: "role",
  number: "number",
  guess: "number",
  count: "number",
  distance: "number",
  answer: "boolean",
  team: "team",
  character_type: "character_type",
  direction: "choice",
  comparison: "choice",
  note: "text",
};

/**
 * Keep saved notes readable when fields are renamed: copy `aliases` from `before` onto fields of `after` with
 * the same key, and when a key of `before` is gone, record it (with its own aliases) as an alias of the first
 * new field of the same section and type. Mutates and returns `after`.
 */
function carryFieldAliases(before, after) {
  ["target", "result"].forEach((section) => {
    const oldFields = before?.interactionSchema?.[section]?.fields || [];
    const newFields = after?.interactionSchema?.[section]?.fields || [];
    const newKeys = new Set(newFields.map((field) => field.key));
    const oldKeys = new Set(oldFields.map((field) => field.key));
    const add = (field, keys) => {
      const aliases = [...new Set([...(field.aliases || []), ...keys])].filter((key) => key && !newKeys.has(key));
      if (aliases.length) field.aliases = aliases;
    };

    // One old key per new field: seat1 + seat2 -> seat keeps seat2's value as an unknown key ("旧:…" in
    // summaries) instead of dropping it.
    const taken = new Set();
    oldFields.forEach((oldField) => {
      const sameKey = newFields.find((field) => field.key === oldField.key);
      if (sameKey) {
        add(sameKey, oldField.aliases || []);
        return;
      }
      const renamed = newFields.find((field) => field.type === oldField.type && !oldKeys.has(field.key) && !taken.has(field.key));
      if (renamed) {
        taken.add(renamed.key);
        add(renamed, [oldField.key, ...(oldField.aliases || [])]);
      }
    });
  });
  return after;
}

/**
 * Keep the hand-set `told` of the result fields that come out the same again, right after the label, where
 * the role files have it. Mutates and returns `after`. The ability text is not compared: look at the marks again after changing it.
 */
function carryToldMarks(before, after) {
  const oldFields = before?.interactionSchema?.result?.fields || [];
  const result = after?.interactionSchema?.result;
  if (result?.fields) {
    result.fields = result.fields.map((field) => {
      const findOld = (key) => oldFields.find((item) => item.key === key && item.type === field.type);
      // A new last member of a numbered group (role4 after role1-3) is told like the others: leaving it out would
      // tell the player only part of the group.
      const numbered = field.key.match(/^([a-z_]+)[2-9]$/);
      const same = findOld(field.key);
      const old = same || (numbered && findOld(`${numbered[1]}1`) && findOld(`${numbered[1]}2`));
      if (typeof old?.told !== "boolean") return field;
      const { key, type, label, ...rest } = field;
      return { key, type, label, told: old.told, ...(same?.toldAs ? { toldAs: same.toldAs } : {}), ...rest };
    });
  }
  return after;
}

/** Keep the hand-set `dies` of the target seats that come out the same again, like `told`. Mutates and returns `after`. */
function carryDeathMarks(before, after) {
  const oldFields = before?.interactionSchema?.target?.fields || [];
  const target = after?.interactionSchema?.target;
  if (target?.fields) {
    target.fields = target.fields.map((field) => {
      const old = oldFields.find((item) => item.key === field.key && item.type === field.type);
      if (!old?.dies) return field;
      const { key, type, label, ...rest } = field;
      return { key, type, label, dies: old.dies, ...rest };
    });
  }
  return after;
}

/** Labels written by this generator, the regex importer before it and the clean-up rules. */
const GENERATED_FIELD_LABELS = new Set([
  "目标号码", "号码", "死亡玩家号码", "记录", "身份", "目标身份", "选择身份", "选择角色", "猜测角色", "声明角色",
  "是否", "数量", "距离", "阵营", "方向", "角色类型", "得知玩家", "得知角色", "选择数字", "选择阵营",
  "比较结果", "猜测数字", "猜测距离", "猜测对象", "选择对象", "查验对象", "下毒对象", "攻击对象", "保护对象", "醉酒对象",
  ...[1, 2, 3, 4, 5].flatMap((index) => [`号码${index}`, `目标号码${index}`, `查验${index}`, `选择${index}`, `候选${index}`, `得知角色${index}`]),
]);

/**
 * Every field of the abilityData has a key, type and label this generator writes (no hand-made fields or
 * hand-written labels). A yes/no label is taken from the ability text, so any label found in the text counts.
 */
function hasOnlyGeneratedFields(abilityData, ability = "") {
  return ["target", "result"].every((section) => {
    const fields = abilityData?.interactionSchema?.[section]?.fields || [];
    return fields.every((field) => {
      // first_seat / once_seat and （首夜） / （每局一次） come from buildFieldsByNight.
      if (GENERATED_FIELD_TYPES[String(field?.key || "").replace(/^(?:first|once)_/, "")] !== field?.type) return false;
      const label = String(field?.label || "").replace(/（(?:首夜|每局一次)）$/, "");
      return GENERATED_FIELD_LABELS.has(label) || (field.type === "boolean" && Boolean(label) && String(ability).includes(label));
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Target: what the player chooses

/**
 * [{ kind: "player"|"role"|"number"|"team"|"direction"|"guess_role"|"guess_number"|"guess_player", count, context, time, limited }]
 * (time: see readClauseTimes; limited: in a 每局游戏限一次 sentence)
 */
function findChoices(ability) {
  const found = [];

  splitSentences(ability).forEach((sentence) => {
    const clauses = splitClauses(sentence);
    const times = readClauseTimes(clauses);
    const limits = readLimits(sentence, clauses);
    clauses.forEach((clause, clauseIndex) => {
      const moment = { time: times[clauseIndex], limited: limits[clauseIndex], someNights: isOnSomeNights(clauses, clauseIndex) };
      const choices = { push: (choice) => found.push({ ...choice, ...moment }) };
      // What the choice does ends where the sentence turns to another night (首个夜晚…他中毒，每个夜晚*…他死亡).
      const turn = clauses.findIndex((item, index) => index > clauseIndex && times[index] !== times[clauseIndex] && [times[index], times[clauseIndex]].includes("first") && /首个夜晚|首夜|每个?(?:夜晚|晚)|夜晚[*＊]/.test(item));
      const context = clauses.slice(clauseIndex, turn < 0 ? undefined : turn).join("，");
      const verbPattern = /选择|猜测|声明/g;
      let match;

      while ((match = verbPattern.exec(clause))) {
        const verb = match[0];
        const prefix = clause.slice(0, match.index);
        const rest = clause.slice(match.index + verb.length);

        // 「选择你」「选择了你」「选择你的善良玩家」 are someone choosing you; 「选择你的阵营」 is your own choice of
        // something of yours.
        if (!isOwnAction(prefix) || /^了你|^你(?!们?的|自己的)|^你们?的[^，。]*?(?:玩家|恶魔|爪牙|镇民|外来者|旅行者|人)/.test(rest)) continue;
        // 「如果你选择了一名爪牙，当晚你可以再次行动」「你选择过的玩家」「如果你没有选择任何玩家」 refer back to the choice.
        if ((/^了/.test(rest) && /(?:如果|若|当)你们?$/.test(prefix)) || /^过/.test(rest) || /(?:没有?|未)$/.test(prefix)) continue;
        // 「得知选择你的角色」: the choice is part of what you learn.
        if (/(?:得知|知道|获知)$/.test(prefix)) continue;
        // 「被你选择的玩家」 refers back to an earlier choice.
        if (verb === "选择" && /^的/.test(rest)) continue;

        if (verb === "猜测") {
          if (/角色|身份/.test(rest)) choices.push({ kind: "guess_role", count: 1, context });
          else if (/距离|几|多少|数量|数字/.test(rest)) choices.push({ kind: "guess_number", count: 1, context });
          else if (/玩家/.test(rest)) choices.push({ kind: "guess_player", count: 1, context });
          continue;
        }

        if (verb === "声明") {
          if (/角色|身份/.test(rest)) choices.push({ kind: "role", count: 1, context, label: "声明角色" });
          continue;
        }

        if (/^是[或/]否/.test(rest)) {
          choices.push({ kind: "yes_no", count: 1, context });
          continue;
        }
        const person = rest.match(PERSON);
        const playerAt = person ? person.index : -1;
        const roleAt = rest.search(/角色/);
        if (playerAt >= 0 && (roleAt < 0 || playerAt < roleAt)) {
          const who = rest.slice(0, playerAt + person[0].length);
          // 「选择杀死该玩家」「选择让恶魔的能力对被你选择的玩家无效」 name someone chosen before.
          if (/(?:该|这名|那名|被你选择的[^，。]*)玩家$/.test(who)) continue;
          choices.push({
            kind: "player",
            ...readRange(who),
            context,
            vague: /任意|至多|最多|至少|若干/.test(rest),
            anyNumber: /任意(?:名|位|个|数量|多)|若干/.test(who),
          });
          // 「选择一名玩家并猜测他的角色」 is handled by the 猜测 match; 「选择两名玩家和一个角色」 adds the role here.
          if (roleAt > playerAt && /和|及|与/.test(rest.slice(playerAt, roleAt))) choices.push({ kind: "role", count: 1, context });
        } else if (roleAt >= 0) {
          choices.push({ kind: "role", count: 1, context });
        } else if (/顺时针|逆时针|方向/.test(rest)) {
          choices.push({ kind: "direction", count: 1, context });
        } else if (/数字|数量/.test(rest)) {
          choices.push({ kind: "number", count: 1, context });
        } else if (/阵营/.test(rest)) {
          choices.push({ kind: "team", count: 1, context });
        }
      }
    });
  });

  return found;
}

function learnsInContext(context) {
  return /你(?:会|也会|将)?(?:得知|知道)|得知他|得知其|告诉你|告知你/.test(context);
}

/** Target fields of a list of choices. */
function buildTargetFields(choices) {
  const fields = [];
  const add = (field) => {
    if (!fields.some((item) => item.key === field.key)) fields.push(field);
  };

  const players = choices.filter((choice) => choice.kind === "player");
  if (players.length) {
    // Several choose-player clauses for the same nights share one row: use the largest count.
    const widest = players.reduce((best, choice) => (choice.count > best.count ? choice : best), players[0]);
    const count = Math.min(widest.count, MAX_GROUP);
    if (count === 1) {
      add(seatField("seat", describeTargetSeat(widest.context)));
    } else {
      const prefix = learnsInContext(widest.context) ? "查验" : "选择";
      for (let index = 1; index <= count; index += 1) {
        const seat = seatField(`seat${index}`, `${prefix}${index}`);
        // 「至多三名玩家」: fewer is a complete choice too.
        add(widest.upTo ? { ...seat, required: false } : seat);
      }
    }
  }

  choices.forEach((choice) => {
    if (choice.kind === "guess_player") add(seatField("guess_seat", "猜测对象"));
    if (choice.kind === "role") add(roleField("role", choice.label || "选择角色"));
    if (choice.kind === "guess_role") add(roleField(fields.some((field) => field.key === "role") ? "guess_role" : "role", "猜测角色"));
    if (choice.kind === "guess_number") add(numberField("guess", /距离/.test(choice.context) ? "猜测距离" : "猜测数字"));
    if (choice.kind === "number") add(numberField("number", "选择数字"));
    if (choice.kind === "team") add(teamField("team", "选择阵营"));
    if (choice.kind === "yes_no") add(booleanField("answer", choice.context.match(/是[或/]否/)[0]));
    if (choice.kind === "direction") add(choiceField("direction", "方向", ["clockwise", "counterclockwise"]));
  });

  return fields;
}

function inferTargetFields(ability, laterReminder) {
  const choices = findChoices(ability);
  return {
    fields: buildFieldsByNight(choices, buildTargetFields, readNights(ability, laterReminder)),
    vague: choices.some((choice) => choice.kind === "player" && choice.vague),
    // 「任意名玩家」 and nothing else: one row per player, as many as needed.
    anyNumber: choices.length > 0 && choices.every((choice) => choice.anyNumber),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Result: what the player learns

// 「当晚你获得一条信息」 is information too; 获得能力 / 获得错误信息 are not.
const LEARN_VERB = /获得(?=[一两三1-3](?:条|个|则)[^，。错误虚假]*信息)|得知|获知|知晓|知道|查看(?!魔典)|告诉你|告知你|被告知/g;
// 「说书人会告诉你」 is information for you whoever speaks; 被告知 keeps the subject check (他被告知 is not yours).
const INHERENTLY_OWN = new Set(["告诉你", "告知你"]);

/**
 * The objects of the role's own learn verbs: 「两名玩家和一个镇民角色」「他们之中是否有恶魔」… as
 * [{ words: [object, ...following clauses], time, limited }] (time and limited as in findChoices).
 */
function findLearnObjects(ability) {
  const objects = [];

  splitSentences(ability).forEach((sentence) => {
    const clauses = splitClauses(sentence);
    const times = readClauseTimes(clauses);
    const limits = readLimits(sentence, clauses);
    clauses.forEach((clause, clauseIndex) => {
      let match;
      LEARN_VERB.lastIndex = 0;
      while ((match = LEARN_VERB.exec(clause))) {
        const verb = match[0];
        const prefix = clause.slice(0, match.index);
        let object = clause.slice(match.index + verb.length);

        if (!INHERENTLY_OWN.has(verb) && !isOwnAction(prefix)) continue;
        // 「如果你因此得知了否」「你得知的爪牙」 refer back to the information; 「当你得知你死亡时」 is a trigger.
        if (/选择|之前/.test(prefix) && /^过/.test(object)) continue;
        if (/^(?:了|的|此事|你(?:已)?死亡|自己(?:已)?死亡)/.test(object) || /时$/.test(object)) continue;
        if (!object && clauses[clauseIndex + 1]) object = clauses[clauseIndex + 1];
        // 「你得知在顺时针方向上，你与该玩家之间有多少名邪恶玩家」: the object can run past a comma, but not
        // into a clause that starts a new action (你要… / 如果… / 然后…).
        const following = [];
        for (const next of clauses.slice(clauseIndex + 1, clauseIndex + 3)) {
          if (/^(?:你(?!与|和)|如果|若|当|然后|并且|且|但|他|她|所有|每|随后|之后)/.test(next)) break;
          following.push(next);
        }
        if (object) objects.push({ words: [object, ...following], time: times[clauseIndex], limited: limits[clauseIndex], someNights: isOnSomeNights(clauses, clauseIndex) });
        break;
      }
    });
  });

  return objects;
}

function booleanLabel(object) {
  const match = object.match(/是否(.+)$/);
  const tail = match ? match[1].replace(/^(?:为|是)?/, "").trim() : "";
  return tail && tail.length <= 8 ? tail : "是否";
}

/** Result seats for 「一名玩家」 (得知玩家) or 「两/三名玩家」 (候选1…). */
function seatsFor(count) {
  if (count < 2) return [seatField("seat", "得知玩家")];
  const seats = [];
  for (let index = 1; index <= Math.min(count, MAX_GROUP); index += 1) seats.push(seatField(`seat${index}`, `候选${index}`));
  return seats;
}

/** The answers a text lists for a comparison (更少/相同/更多), in its order, or null. */
function readComparison(text) {
  const words = text.match(/更[多少高低大小]|相[同等]|一样/g) || [];
  const options = [...new Set(words)];
  return options.length >= 3 && options.filter((word) => word.startsWith("更")).length === 2 ? options : null;
}

/** Fields for one learn object, most specific shape first. */
function classifyLearnObject(object) {
  const text = String(object || "")
    .replace(/（[^）]*）|\([^)]*\)/g, "")
    .trim();

  const groupWithRole = text.match(/([一二两三四五1-5])(?:名|个|位)[^，。]*?玩家(?:和|及|与)[^，。]*?角色/);
  if (groupWithRole) {
    const count = COUNT_WORDS[groupWithRole[1]];
    if (count >= 2) {
      const seats = [];
      for (let index = 1; index <= Math.min(count, MAX_GROUP); index += 1) seats.push(seatField(`seat${index}`, `候选${index}`));
      return [...seats, roleField("role", "得知角色")];
    }
    return [seatField("seat", "得知玩家"), roleField("role", "得知角色")];
  }

  // 「数量是否相同」「是否是恶魔」 ask yes/no even when they mention a number or a distance.
  if (/是否|有没有|是不是/.test(text)) return [booleanField("answer", booleanLabel(text))];
  if (/距离(?:是)?(?:多少|几)?$/.test(text)) return [numberField("distance", "距离")];
  // 「更少/相同/更多」「更多、更少或相等」: a comparison, not the number itself.
  const comparison = readComparison(text);
  if (comparison) return [choiceField("comparison", "比较结果", comparison)];
  if (/多少|几(?:名|个|对|位|人|次|票)?|数量|人数|数字|之和|总和|总数|次数/.test(text)) return [numberField("count", "数量")];

  // 「他是谁」「哪些玩家是外来者」 name a player.
  if (/^谁是|是谁|了谁|谁$|哪(?:一)?(?:名|位|些)[^，。]{0,6}?玩家/.test(text)) return [seatField("seat", "得知玩家")];

  // The head noun is 玩家: 「一名与上个夜晚得知的玩家角色类型不同的玩家」「两名阵营不同的玩家」.
  const people = text.match(/([一二两三四五1-5])(?:名|个|位)[^，。]*?玩家$/);
  if (people) return seatsFor(COUNT_WORDS[people[1]]);

  if (/角色类型/.test(text)) {
    return /一名[^，。]*?玩家的角色类型/.test(text)
      ? [seatField("seat", "得知玩家"), characterTypeField("character_type", "角色类型")]
      : [characterTypeField("character_type", "角色类型")];
  }

  if (/哪个方向|哪一侧|哪边|顺时针还是逆时针/.test(text)) {
    return [choiceField("direction", "方向", ["clockwise", "counterclockwise"])];
  }

  if (/[一1](?:名|个|位)[^，。]*?玩家(?:的|及他的|和他的)(?:角色|身份)/.test(text)) {
    return [seatField("seat", "得知玩家"), roleField("role", "得知角色")];
  }
  // 「一个与之前不同阵营的在场角色」 asks for the role; the alignment only describes it.
  if (/阵营/.test(text) && !/阵营的[^，。]*?角色$/.test(text)) return [teamField("team", "阵营")];

  // 名 counts people; 「一个…玩家」 is a player only when 玩家 is the head noun (not 「一个和该玩家有关的标记」).
  const players = text.match(/([一二两三四五1-5])(?:名[^，。]*?(?:玩家|旅行者|爪牙|恶魔|镇民|外来者)|(?:个|位)[^，。]*?玩家(?=$|[和及与]))/);
  if (players && !/角色|身份/.test(text.slice(0, players.index))) return seatsFor(COUNT_WORDS[players[1]]);
  if (/玩家$/.test(text)) return [seatField("seat", "得知玩家")];

  // 「恶魔的伪装」 is a role that is not in play.
  if (/角色|身份|伪装$/.test(text)) {
    const count = readCount(text.slice(0, text.search(/角色|身份|伪装$/)));
    if (count >= 2) {
      const roles = [];
      for (let index = 1; index <= Math.min(count, MAX_GROUP); index += 1) roles.push(roleField(`role${index}`, `得知角色${index}`));
      return roles;
    }
    return [roleField("role", "得知角色")];
  }

  return [];
}

/** The fields of one learn object: as few of its words as name an answer. */
function classifyLearnWords(words) {
  for (let count = 1; count <= words.length; count += 1) {
    const found = classifyLearnObject(words.slice(0, count).join("，"));
    if (found.length) return found;
  }
  return [];
}

/**
 * The result fields of the objects learnt at one moment. A free-text note when something is learnt at a named time
 * but its shape is not clear (得知一段短语); 「你会得知错误的信息」 is no information of its own.
 */
function buildResultFields(objects) {
  const fields = [];
  objects.flatMap(({ words }) => classifyLearnWords(words)).forEach((field) => {
    if (!fields.some((item) => item.key === field.key)) fields.push(field);
  });
  if (!fields.length && objects.some(({ words, time }) => time && !/^(?:错误|虚假)/.test(words[0]))) fields.push(noteField());
  return fields;
}

function noteField() {
  return textField("note", "记录", null);
}

function inferResultFields(ability, laterReminder) {
  const objects = findLearnObjects(ability);
  const shapes = objects.filter(({ words }) => classifyLearnWords(words).length).length;
  const fields = buildFieldsByNight(objects, buildResultFields, readNights(ability, laterReminder));

  if (objects.length && !fields.length) fields.push(noteField());

  return { fields, uncertain: objects.length > 0 && (shapes === 0 || shapes < objects.length) };
}

// ---------------------------------------------------------------------------------------------------------------
// One schema for several moments

/**
 * On which nights the role's own choices and information happen, over the whole text, or null when the text ties
 * none of them to a night (the caller then falls back to the wording and the night order).
 * - first / later / each: some choice or information belongs to 首个夜晚 / 每个夜晚* / 每个夜晚
 * - triggered: some of it follows an event of a later moment (如果他死亡，当晚你会得知…)
 * - unread: only the first night was read, but the text goes on to an action of the role itself at another moment
 *   (你可以选择杀死该玩家 / 你可以支付…) that gave no field: the role must keep its rows on the other nights
 * - again: the role may do its first-night action once more later (你重获能力 / 被唤醒再次进行选择)
 * - repeats: some of it is outside the 每局游戏限一次 sentence, so the whole ability is not once per game
 */
function readNights(ability, laterReminder = "") {
  // A quoted ability (获得能力：“每个夜晚*，…”) and choices made by day keep the plain reading, and so does a limit
  // on the whole ability (该能力每局游戏限一次 / （每局游戏限一次）).
  const text = stripBrackets(ability);
  if (/[“「"][^”」"]*(?:夜晚|每晚)[^”」"]*[”」"]/.test(text) || hasEachDayTiming(text)) return null;
  if (/（[^）]*限一次[^）]*）/.test(text) || splitSentences(text).some((sentence) => /限一次$/.test(sentence) && isOncePerGameSentence(sentence))) {
    return null;
  }
  const items = [...findChoices(ability), ...findLearnObjects(ability)];
  const has = (time) => items.some((item) => item.time === time);
  if (has("day")) return null;
  const nights = { first: has("first"), later: has("later"), each: has("each"), triggered: has("triggered") };
  if (!nights.first && !nights.later && !nights.each) return null;
  nights.unread = nights.first && !nights.later && !nights.each && !nights.triggered && (hasUnreadLaterAction(ability) || /唤醒|告知|告诉/.test(laterReminder));
  nights.again = nights.first && mayComeAgain(ability);
  nights.limited = items.some((item) => item.limited);
  nights.repeats = items.some((item) => !item.limited && item.time && item.time !== "triggered");
  return nights;
}

const AGAIN = /再次(?:进行)?(?:选择|使用|得知)|重获(?:此|该|这个)?能力|重新获得(?:此|该|这个)?能力/g;

function mayComeAgain(ability) {
  return splitSentences(ability).some((sentence) =>
    splitClauses(sentence).some((clause) => [...clause.matchAll(AGAIN)].some((match) => /你/.test(clause.slice(0, match.index)) && isOwnAction(clause.slice(0, match.index)))),
  );
}

const LATER_ACTION = /选择|决定|指定|支付|使用|猜测|询问|得知|知道|获知/g;

/** An action or information of the role itself (你可以选择…) in a clause about another night than the first. */
function hasUnreadLaterAction(ability) {
  return splitSentences(ability).some((sentence) => {
    const clauses = splitClauses(sentence);
    const times = readClauseTimes(clauses);
    return clauses.some(
      (clause, index) =>
        ["later", "each", "triggered"].includes(times[index]) &&
        [...clause.matchAll(LATER_ACTION)].some((match) => {
          const prefix = clause.slice(0, match.index);
          return /你/.test(prefix) && isOwnAction(prefix) && !/^(?:[了过的]|自己)/.test(clause.slice(match.index + match[0].length));
        }),
    );
  });
}

/** Phase of a role whose own choices and information are tied to nights. */
function phaseOfNights(nights) {
  // A sentence without any time (如果该爪牙与你邻座，你会得知他的角色) belongs to the first night it follows.
  if (nights.first) return nights.later || nights.each || nights.triggered || nights.unread || nights.again ? "each_night" : "first_night";
  return nights.each ? "each_night" : "each_night_star";
}

/**
 * Build the fields of one section. What the role does on the first night, on the other nights and once per game
 * are different questions, so their fields stay apart instead of being merged into one row:
 * - a first-night field gets nightScope "first" and the later ones "later"; the same question asked on the first
 *   and on the later nights is one field without a scope;
 * - when both use one key for different things (首夜下毒，之后每晚杀人), or both happen on the first night (首夜选一名，
 *   每个夜晚再选一名), the first-night one is named first_<key>;
 * - a first-night field that may come up again (你重获能力) is optional and stays open on the other nights;
 * - with an unread later action the first-night fields stay open on every night: hiding them would leave no input;
 * - a 每局游戏限一次 field beside a repeated one is optional, labelled （每局一次）, and named once_<key> on a clash.
 */
function buildFieldsByNight(items, build, nights) {
  if (!nights || !items.length) return build(items);
  const extra = nights.repeats ? items.filter((item) => item.limited) : [];
  const own = items.filter((item) => !extra.includes(item));
  const scoped = nights.first && !nights.unread && phaseOfNights(nights) === "each_night";
  const firstItems = scoped ? own.filter((item) => item.time === "first") : [];
  const otherItems = own.filter((item) => !firstItems.includes(item));
  // After a first-night action, 「如果他死亡，当晚你会得知…」 is for a later night; beside a nightly one it may come up on any.
  const isLater = (item) => item.time === "later" || (item.time === "triggered" && nights.first);
  const scopeOf = (group) => (phaseOfNights(nights) === "each_night" && group.length && group.every(isLater) ? { nightScope: "later" } : {});

  const someNights = otherItems.length > 0 && otherItems.every((item) => item.someNights);
  const others = build(otherItems).map((field) => ({ ...field, ...(someNights ? { required: false } : {}), ...scopeOf(otherItems) }));
  const fields = [];
  build(firstItems).forEach((field) => {
    const other = others.find((item) => item.key === field.key);
    if (other?.label === field.label && other.nightScope === "later") {
      delete other.nightScope;
      other.required = other.required || field.required;
      return;
    }
    const label = other?.label === field.label ? `${field.label}（首夜）` : field.label;
    fields.push({ ...field, key: other ? `first_${field.key}` : field.key, label, ...(nights.again ? { required: false } : { nightScope: "first" }) });
  });
  fields.push(...others);
  build(extra).forEach((field) => {
    const key = fields.some((item) => item.key === field.key) ? `once_${field.key}` : field.key;
    fields.push({ ...field, key, label: `${field.label}（每局一次）`, required: false, ...scopeOf(extra) });
  });
  return fields;
}

function makeSchemaNode(fields, isOnce) {
  if (!fields.length) {
    return { repeatMode: "none", defaultRows: 0, fields: [] };
  }
  return {
    repeatMode: isOnce ? "once" : "sequence",
    defaultRows: isOnce ? 1 : 3,
    fields,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Timing

function hasOncePerGameTiming(ability) {
  if (/每局(?:游戏)?(?:限|只能|仅)?一次/.test(ability)) return true;
  // A bare 限一次 is per game unless it is 每个夜晚限一次 / 每个白天限一次.
  return /限一次/.test(ability.replace(LIMITED_TO_NIGHT, "").replace(LIMITED_TO_DAY, ""));
}

function hasEachDayTiming(ability) {
  return /每个白天|每天白天|每个白昼|每天(?!夜晚)/.test(ability);
}

function hasEachNightTiming(ability) {
  return /每个夜晚|每晚|每天夜晚|每夜|每个黎明/.test(ability);
}

/** The text only ever speaks of the first night (no other night, 当晚 or 第N个夜晚). */
function hasOnlyFirstNightTiming(ability) {
  return /首个夜晚/.test(ability) && !/每个?夜晚|每晚|每夜|当晚|今晚|夜晚时|在夜晚|第[二三四五六七八九十\d]+个?夜晚|每个黎明/.test(ability);
}

function hasEachNightStarTiming(ability) {
  return /每个夜晚[*＊]|每晚[*＊]|夜晚时[*＊]|夜晚[*＊]/.test(ability);
}

function inferUsagePattern(ability, hasFirstNight, hasOtherNight) {
  if (hasOncePerGameTiming(ability)) return "once_per_game";
  if (LIMITED_TO_DAY.test(ability) && !hasEachNightTiming(ability)) return "once_per_day";
  if (hasEachDayTiming(ability) && !hasEachNightTiming(ability)) return "once_per_day";
  if (hasEachNightTiming(ability)) return "once_per_night";
  if (hasEachDayTiming(ability)) return "once_per_day";
  if (hasOnlyFirstNightTiming(ability)) return "once";
  if (hasFirstNight && !hasOtherNight) return "once";
  if (hasOtherNight) return "once_per_night";
  return "passive";
}

function inferPhaseTiming(ability, hasFirstNight, hasOtherNight, isSetupOnly, isEvent) {
  if (hasEachDayTiming(ability) && !hasEachNightTiming(ability)) return "each_day";
  if (hasEachNightStarTiming(ability)) return "each_night_star";
  if (hasEachNightTiming(ability)) return "each_night";
  if (hasOnlyFirstNightTiming(ability)) return "first_night";
  if (hasFirstNight && !hasOtherNight) return "first_night";
  if (hasOtherNight) return "each_night";
  if (isSetupOnly) return "setup";
  if (isEvent) return null;
  return "passive";
}

const EVENT_WORDS = /每当|当(?![晚天日夜前时])|如果[^。]*?(?:死亡|死于)|提名|处决|投票|落败|获胜/;

function isEventTriggeredAbility(ability, hasFirstNight, hasOtherNight) {
  return EVENT_WORDS.test(stripBrackets(ability)) && !hasFirstNight && !hasOtherNight;
}

function eventInClause(clause) {
  if (/被处决|死于处决/.test(clause)) return "on_execution";
  const candidates = [
    ["on_nomination", clause.search(/提名/)],
    ["on_execution", clause.search(/处决/)],
    ["on_vote", clause.search(/投票/)],
    ["on_death", clause.search(/死亡|死于|死去/)],
  ].filter(([, index]) => index >= 0);
  if (!candidates.length) return null;
  return candidates.sort((left, right) => left[1] - right[1])[0][0];
}

/** The event named in the triggering clause (当… / 如果… / 每当…), else anywhere in the text. */
function inferEventTiming(ability) {
  const clauses = splitSentences(ability).flatMap(splitClauses);
  for (const clause of clauses) {
    if (/^(?:在[^，]*?)?(?:每当|当(?![晚天日夜前时])|如果|若)/.test(clause)) {
      const event = eventInClause(clause);
      if (event) return event;
    }
  }
  return eventInClause(stripBrackets(ability));
}

function needsAbilityReview(ability, { vagueTarget = false, uncertainResult = false } = {}) {
  if (/变成|交换|转变|疯狂|创造.*恶魔|代替|额外进行|互相知道|无法获胜|阵营落败|阵营获胜/.test(ability)) return true;
  if (/说书人决定|可能|至多|任意|秘密|所有|全部|邻近|旅行者/.test(ability)) return true;
  return vagueTarget || uncertainResult;
}

function buildAbilityTags(officialRole, pageType) {
  const tags = [];
  if (Number(officialRole.firstNight) > 0) tags.push("首夜");
  if (Number(officialRole.otherNight) > 0) tags.push("每晚");
  if (officialRole.setup) tags.push("设置");
  if (pageType === "pick_and_record") tags.push("主动选择");
  if (pageType === "record_result_only") tags.push("信息型");
  if (pageType === "event_triggered") tags.push("事件触发");
  return tags.length ? tags : ["被动"];
}

// ---------------------------------------------------------------------------------------------------------------
// Semantics

function getSchemaFields(node) {
  return Array.isArray(node?.fields) ? node.fields : [];
}

function countFieldsByType(node, type) {
  return getSchemaFields(node).filter((field) => field?.type === type).length;
}

function hasFieldType(node, type) {
  return getSchemaFields(node).some((field) => field?.type === type);
}

function hasFieldKey(node, key) {
  return getSchemaFields(node).some((field) => field?.key === key);
}

function inferRoleTypeHint(ability) {
  if (/镇民/.test(ability)) return "townsfolk";
  if (/外来者/.test(ability)) return "outsider";
  if (/爪牙/.test(ability)) return "minion";
  if (/恶魔/.test(ability)) return "demon";
  return null;
}

function inferBooleanQuestionKind(ability) {
  if (/恶魔/.test(ability)) return "demon_check";
  if (/同阵营|同一阵营|相同阵营/.test(ability)) return "team_relation";
  if (/投票/.test(ability)) return "vote_check";
  if (/提名/.test(ability)) return "nomination_check";
  return "boolean_check";
}

function inferNumberKind(ability) {
  if (/距离/.test(ability)) return "distance";
  if (/死亡|死去|死者/.test(ability)) return "death_count";
  if (/邪恶|恶/.test(ability)) return "evil_count";
  return "count";
}

function inferSemanticOperations({ ability, officialRole = {}, roleData = {}, target, result, pageType, eventTiming }) {
  const operations = [];
  const targetSeatCount = countFieldsByType(target, "seat");
  const resultSeatCount = countFieldsByType(result, "seat");
  const hasResultRole = hasFieldType(result, "role");

  if (officialRole.setup || roleData.setup || roleData.setupMeta?.configurationAdjustments?.length) {
    operations.push({ kind: "setup_modifier", adjustments: roleData.setupMeta?.configurationAdjustments || [] });
  }
  if (targetSeatCount) operations.push({ kind: "choose_player", count: targetSeatCount, source: "target" });
  if (hasFieldType(target, "role")) operations.push({ kind: "choose_role", source: "target" });

  if (hasFieldKey(result, "seat1") && hasFieldKey(result, "seat2") && hasResultRole) {
    operations.push({ kind: "learn_role_in_group", seats: resultSeatCount || 2, roleType: inferRoleTypeHint(ability) });
  } else if (targetSeatCount && hasResultRole) {
    operations.push({ kind: "learn_role_at_target", targetSource: "target" });
  } else if (hasResultRole) {
    operations.push({ kind: "learn_role", roleType: inferRoleTypeHint(ability) });
  }
  if (hasFieldType(result, "character_type")) operations.push({ kind: "learn_character_type" });
  if (hasFieldType(result, "boolean")) operations.push({ kind: "learn_boolean", question: inferBooleanQuestionKind(ability) });
  if (hasFieldType(result, "number")) operations.push({ kind: "learn_number", numberKind: inferNumberKind(ability) });
  if (hasFieldType(result, "team")) operations.push({ kind: "learn_team" });
  if (resultSeatCount && !hasResultRole) operations.push({ kind: "learn_player", count: resultSeatCount });

  if (/中毒|醉酒|失去能力/.test(ability)) operations.push({ kind: "apply_status_effect", effect: "poison_drunk_or_malfunction" });
  if (/保护|不会死亡|免于死亡|免受|免疫|无效/.test(ability)) operations.push({ kind: "protect_player" });
  if (/死亡|死去|处决/.test(ability) && !operations.some((operation) => operation.kind === "learn_number")) {
    operations.push({ kind: "death_or_execution_effect" });
  }
  if (pageType === "event_triggered" || eventTiming) operations.push({ kind: "event_trigger", eventTiming: eventTiming || null });

  if (!operations.length) {
    operations.push({ kind: pageType === "rule_modifier" || pageType === "no_input" ? "passive_rule" : "manual_record" });
  }
  return operations;
}

function makeAbilitySemantics({ ability, officialRole, roleData, target, result, pageType, phaseTiming, eventTiming, usagePattern, needsReview }) {
  return {
    schemaVersion: 1,
    reviewStatus: needsReview ? "needs_review" : "auto",
    confidence: needsReview ? 0.45 : 0.75,
    timing: { phase: phaseTiming, event: eventTiming, frequency: usagePattern },
    actor: {
      drivenBy: pageType === "pick_and_record" ? "player" : pageType === "rule_modifier" ? "system" : "storyteller",
    },
    operations: inferSemanticOperations({ ability, officialRole, roleData, target, result, pageType, eventTiming }),
  };
}

function makeSourceAbilityData(roleData, officialRole = {}) {
  return {
    source: "role-file",
    roleId: roleData.id || "",
    officialId: officialRole.id || roleData.englishName || "",
    sourceHash: makeSourceAbilityHash(roleData),
    sourceHashFields: ROLE_ABILITY_SOURCE_HASH_FIELDS,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Whole abilityData

/** Recompute everything that is derived from abilityMeta + interactionSchema (after clean-up rules changed them). */
function refreshDerivedAbilityData(abilityData, roleData, officialRole, needsReview, deduction) {
  const ability = roleData.ability || "";
  const meta = abilityData.abilityMeta;
  const { target, result } = abilityData.interactionSchema;

  abilityData.abilitySemantics = makeAbilitySemantics({
    ability,
    officialRole,
    roleData,
    target,
    result,
    pageType: meta.pageType,
    phaseTiming: meta.phaseTiming,
    eventTiming: meta.eventTiming,
    usagePattern: meta.usagePattern,
    needsReview,
  });
  delete abilityData.deduction;
  if (deduction) abilityData.deduction = deduction;
  return applyAbilityTermMetadata(abilityData, roleData);
}

/**
 * The sentences of the other-night reminder about the role itself (唤醒峨眉再告知其一条信息). Empty when the reminder
 * only repeats the ability text.
 */
function readLaterReminder(roleData, ability) {
  const plain = (text) => String(text || "").replace(/\s+/g, "");
  const reminder = plain(roleData.otherNightReminder);
  // 「再告知其一条信息」「让他选择」: he is told or asked something, not just woken.
  if (!reminder || !roleData.name || plain(ability).includes(reminder) || reminder.includes(plain(ability))) return "";
  const name = plain(roleData.name).replace(/[※★▲*]/g, "");
  return reminder.split(/[。；]/).filter((sentence) => /告知|告诉|选择|指向|展示/.test(sentence) && new RegExp(`(?<!不)(?:唤醒|告知|告诉)${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(sentence)).join("。");
}

/**
 * Build role abilityData from the role text.
 * officialRole: { id, ability, firstNight, otherNight, setup } (official JSON role object, or the same shape
 * derived from the library: firstNight/otherNight > 0 when the role has a place in a night order).
 */
function makeRoleAbilityData(roleData, officialRole = {}) {
  const ability = officialRole.ability || roleData.ability || "";
  const role = { ...roleData, ability };
  const hasFirstNight = Number(officialRole.firstNight) > 0;
  const hasOtherNight = Number(officialRole.otherNight) > 0;
  // What the text ties to a night decides; the night order only fills in when it names none.
  const laterReminder = readLaterReminder(roleData, ability);
  const nights = readNights(ability, laterReminder);
  const nightPhase = nights ? phaseOfNights(nights) : null;
  const isLimited = hasOncePerGameTiming(ability) && !nights?.repeats;
  const usagePattern =
    !nights || isLimited ? inferUsagePattern(ability, hasFirstNight, hasOtherNight) : nightPhase === "first_night" ? "once" : "once_per_night";
  const isOnceRecord = usagePattern === "once" || usagePattern === "once_per_game";
  const targetInfo = inferTargetFields(ability, laterReminder);
  const resultInfo = inferResultFields(ability, laterReminder);
  const target = makeSchemaNode(targetInfo.fields, isOnceRecord);
  if (targetInfo.anyNumber && target.repeatMode === "sequence") target.repeatMode = "variable";
  const result = makeSchemaNode(resultInfo.fields, isOnceRecord);
  const chooses = target.fields.length > 0;
  const learnsInfo = result.fields.length > 0;
  const isEvent = !nights && isEventTriggeredAbility(ability, hasFirstNight, hasOtherNight);
  const isSetupOnly = Boolean(officialRole.setup ?? roleData.setup) && !hasFirstNight && !hasOtherNight;
  const needsReview = needsAbilityReview(ability, { vagueTarget: targetInfo.vague, uncertainResult: resultInfo.uncertain });
  const phaseTiming = nightPhase || inferPhaseTiming(ability, hasFirstNight, hasOtherNight, isSetupOnly, isEvent);
  const eventTiming = isEvent ? inferEventTiming(ability) : null;
  const pageType = chooses
    ? "pick_and_record"
    : learnsInfo
      ? "record_result_only"
      : isEvent
        ? "event_triggered"
        : isSetupOnly
          ? "rule_modifier"
          : "no_input";

  const abilityData = {
    id: roleData.id,
    englishName: roleData.englishName,
    name: roleData.name,
    schemaVersion: 2,
    generatedFromOfficial: true,
    sourceAbility: makeSourceAbilityData(role, officialRole),
    needsReview,
    reviewReason: needsReview ? "官方能力文本包含复杂结算，需人工确认笔记页记录字段。" : "",
    tags: buildAbilityTags({ ...officialRole, setup: officialRole.setup ?? roleData.setup }, pageType),
    abilityMeta: {
      pageType,
      phaseTiming,
      eventTiming,
      usagePattern,
      activationMode: chooses ? "active" : isEvent ? "conditional" : "passive",
      drivenBy: chooses ? "player" : isSetupOnly ? "system" : "storyteller",
      recordable: pageType !== "no_input" && pageType !== "rule_modifier",
    },
    interactionSchema: { target, result },
  };

  // Conservative clean-up rules (first-night-only / night-star timing, empty recordable, role type filters)
  // and seat filters (存活 / 死亡 / 除你以外) apply to fresh data exactly as they do to the library.
  const draft = { ...role, abilityData };
  planCleanup(draft).forEach((step) => step.apply(abilityData));
  applySeatFilters(draft, inferSeatFilters(draft));
  // The deduction profile is inferred from the cleaned-up data, exactly as sync-deduction-profiles.js infers it
  // from the stored YAML, so the two never disagree. A world effect (中毒、醉酒…) survives a switch to
  // "not recordable" because inferDeductionData does not gate it on recordable.
  const deduction = inferDeductionData(abilityData, role);

  return refreshDerivedAbilityData(abilityData, role, officialRole, needsReview, deduction);
}

module.exports = {
  GENERATED_FIELD_TYPES,
  carryFieldAliases,
  carryDeathMarks,
  carryToldMarks,
  classifyLearnObject,
  findChoices,
  findLearnObjects,
  hasOnlyGeneratedFields,
  inferEventTiming,
  inferPhaseTiming,
  inferResultFields,
  inferTargetFields,
  inferUsagePattern,
  isOwnAction,
  makeAbilitySemantics,
  makeRoleAbilityData,
  makeSourceAbilityData,
};
