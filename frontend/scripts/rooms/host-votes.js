// 说书人端：手机提名和举手。请求的收发在 host.js，画在哪里由 votes-state.js 决定，这里是和这份迁移（room_votes）有关的部分。
//
// 手机只是代替说书人记票：提名要他确认、票要他核对过按「记入」，才写进对局；他改的永远优先。不判断谁能提名、票算不算数，只提醒。
// 这一块在「时间线」上，常当着玩家的面看，所以只写大家都知道的事：不写角色，也不因为谁的能力会影响投票而有任何不同。
//
// 要做的事都先记成「想要的样子」（want、vote、answers、ends），再由 run() 一件一件告诉服务器，直到它那里也一样：
// 断网、超时、重复点击、刷新页面都不会记两次。
import { getActiveGame } from "../notes-state.js";
import { getExileThreshold, getDayExecutionThreshold, getDayRecord, isExileNomination } from "../notes/notes-day-records.js";
import { isDeadVoterOnDay, isGhostVoteUsed } from "../notes/notes-death.js";
import { addPhoneNomination, setNominationVoters } from "../notes/notes-game-actions.js";
import { isTravellerPlayer } from "../notes/notes-core.js";
import { isScreenSettling, markScreenChange } from "../notes/notes-storyteller-tap-guard.js";
import { createUuid, escapeHtml as html } from "../utils.js";
import { refreshVotes, setVoteTool } from "./votes-state.js";

const PACE_MS = 2000;
const VOTING_MS = 1000; // 正在举手时看得勤一点
const WAIT_MAX_MS = 16000;
const NIGHT_TRIES = 8; // 刚天亮，圆桌还没更新到今天：等它这么多秒

const nominationIdOf = (call) => "nomination-" + call;
const seatLabel = (player) => `${player.seat}号${player.name ? ` ${player.name}` : ""}`;
const seatNumbers = (players) => players.map((player) => player.seat + "号").join("、");

/** 今天是第几天；不是白天、对局结束了是 0。 */
export const votingDay = (game) => (game.phaseType === "day" && !game.endedAt ? Number(game.phaseNumber) || 1 : 0);

/** 今天已经提过名的、被提名过的和旅行者，都是大家看得到的。流放不算提名。 */
export function describeMarks(game, day) {
  const nominations = (getDayRecord(game, day)?.nominations || []).filter((item) => item.nomineeSeat && !isExileNomination(game, item));
  const idsAt = (field) => {
    const seats = new Set(nominations.map((item) => String(item[field])));
    return game.players.filter((player) => seats.has(String(player.seat))).map((player) => player.id);
  };
  return { by: idsAt("nominatorSeat"), of: idsAt("nomineeSeat"), travellers: game.players.filter(isTravellerPlayer).map((player) => player.id) };
}

/** 一条手机提名旁边的提醒：只提醒，不拦。流放谁都能发起，不提醒。 */
export function warnings(game, day, from, to) {
  if (isTravellerPlayer(to)) return [];
  const marks = describeMarks(game, day);
  return [
    isDeadVoterOnDay(from, day) && `${from.seat}号已死亡`,
    marks.by.includes(from.id) && `${from.seat}号今天已经提名过`,
    marks.of.includes(to.id) && `${to.seat}号今天已经被提名过`,
  ].filter(Boolean);
}

/**
 * 核对用的一排座位，从被提名人的下一位起顺时针排，他自己最后。vote：{ target, day, exile, hands, picks }，seats 是名单。
 * up 是现在算不算一票：说书人点过的以他为准（pick），否则看手机；死人票已经用在别处的先不算（spent），要他点一下。
 */
export function planVotes(game, vote, seats) {
  const players = [...game.players].sort((left, right) => left.seat - right.seat);
  const after = players.findIndex((player) => player.id === vote.target) + 1;
  const claimed = new Set(seats.filter((seat) => seat.claim).map((seat) => seat.player));
  const recorded = new Set((findNomination(game, vote)?.voterSeats || []).map(String));
  return [...players.slice(after), ...players.slice(0, after)].map((player) => {
    const hand = vote.hands.get(player.id);
    const pick = vote.picks.get(player.id);
    const dead = isDeadVoterOnDay(player, vote.day);
    const spent = !vote.exile && dead && isGhostVoteUsed(game, player) && !recorded.has(String(player.seat));
    return { player, hand, pick, dead, spent, isClaimed: claimed.has(player.id), up: pick ?? Boolean(hand?.up && !spent) };
  });
}

function findNomination(game, { day, nomination }) {
  return getDayRecord(game, day)?.nominations.find((item) => item.id === nomination);
}

const describeRow = ({ hand, pick, spent, isClaimed, up }) => (pick !== undefined ? up ? "手动 · 计票" : "手动 · 不计"
  : !hand ? isClaimed ? "手机没收到" : "没用手机"
    : hand.up && spent ? "举手 · 票已用" : (hand.up ? "举手" : "没举") + (hand.fresh ? " · 刚改过" : ""));

function renderChip(row) {
  const { player, dead, up, hand, pick } = row;
  const text = describeRow(row);
  const asks = pick === undefined && (!hand || hand.fresh || (hand.up && row.spent));
  return `<li><button type="button" class="room-vote-chip${up ? " is-up" : ""}${asks ? " is-asking" : ""}" aria-pressed="${up}"
    aria-label="${html(`${seatLabel(player)}${dead ? "，已死亡" : ""}，${text}`)}" data-notes-action="votes-pick" data-player="${html(player.id)}"
    data-focus-key="vote-pick:${html(player.id)}"><b>${player.seat}号${dead ? " 亡" : ""}</b><small>${text}</small></button></li>`;
}

const button = (action, label, { kind = "secondary", data = "", key = "", disabled = false } = {}) =>
  `<button type="button" class="${kind}-link" data-notes-action="votes-${action}" data-focus-key="votes-${action}${key}"${data}${disabled ? " disabled" : ""}>${label}</button>`;

// 刷新之后还认得：哪一次举手说书人手动改过谁，和还没告诉服务器的「已经记入」「取消」。只留在这个标签页里。
const memoryKey = (invitation) => "notes-room-votes:" + invitation;
function remember(invitation, value) {
  try { sessionStorage.setItem(memoryKey(invitation), JSON.stringify(value)); }
  catch { /* 刷新后重新点一下 */ }
}
function recall(invitation) {
  try { return JSON.parse(sessionStorage.getItem(memoryKey(invitation))) || {}; }
  catch { return {}; }
}

/**
 * 一间房的手机提名和举手。room 由 host.js 给，和 createTells 用的是同一个：
 *   call、isMissing、write、invitation、isActive、live、seats、isOutdated、lost 见那里；另有 isOpen()：还在这一局、没换成别的画面；
 *   sync()：现在就发布一次圆桌。
 */
export function createVotes(room, gameId) {
  let missing = false;   // 迁移还没执行：什么也不显示。刷新页面再重新试
  let elsewhere = false; // 服务器说已经由另一个页面同步了
  let floor = null;      // 服务器上次说的样子；读到过才有入口
  let isKnown = false;
  let want = 0;          // 说书人要开放手机提名的是第几天，0 是不开放
  let sentMarks = "";
  let vote = null;       // 正在进行的举手：{ id, day, nomination, caller, target, exile, want, state, hands, picks, isLocal }
  const answers = new Map(); // 手机提名 → 采不采用
  const ends = new Map();    // 举手 → finish / cancel
  let issued = 0, applied = 0, writing = false, listing = false;
  let listedAt = 0, nextAt = 0, failures = 0, nights = 0, timer, pace = 0;
  let notice = "";

  const game = getActiveGame;
  const today = () => votingDay(game());
  const canRun = () => !missing && !elsewhere && room.isActive() && room.live();
  const canUse = () => canRun() && Boolean(floor) && room.isOpen() && Boolean(today());
  const playerOf = (id) => game().players.find((player) => player.id === id);
  const playerAt = (seat) => game().players.find((player) => String(player.seat) === String(seat));
  const save = () => remember(room.invitation(), { ends: [...ends], vote: vote && { id: vote.id, picks: [...vote.picks] } });
  const refresh = () => { if (room.isActive()) refreshVotes(); };

  // -------------------------------------------------------------------------------------------------
  // 和服务器对齐

  function endVote(action, text = "") {
    ends.set(vote.id, action);
    vote = null;
    notice = text;
    markScreenChange();
    save();
  }

  const readHands = (hands) => new Map(hands.map(({ player, up, fresh }) => [player, { up, fresh }]));

  /** 服务器上有一次举手、这个页面还不知道（刷新过、刚接手、别处开始的）：接着用它。 */
  function adopt() {
    const seen = floor.ballot;
    if (vote || !seen || ends.has(seen.id)) return;
    const kept = recall(room.invitation()).vote;
    vote = { ...seen, want: seen.state, hands: readHands(seen.hands), picks: new Map(kept?.id === seen.id ? kept.picks : []) };
  }

  function apply(answer, ticket) {
    if (ticket < applied || !room.isActive()) return;
    applied = ticket;
    if (answer.superseded) {
      elsewhere = true;
      return;
    }
    if (answer.stale) return;
    if (!isKnown) {
      isKnown = true;
      want ||= answer.open ? today() : 0;
      for (const [id, action] of recall(room.invitation()).ends || []) ends.set(id, action);
    }
    const waiting = (list) => list.filter(({ id }) => !answers.has(id)).map(({ id }) => id).join();
    if (floor && waiting(floor.calls) !== waiting(answer.calls)) {
      const gone = floor.calls.filter(({ id }) => !answers.has(id) && !answer.calls.some((call) => call.id === id)).map(({ player }) => playerOf(player)).filter(Boolean);
      if (gone.length && today()) notice = `${seatNumbers(gone)}的提名已经收回或失效。`;
      if (gone.length) markScreenChange();
    }
    floor = answer;
    const seen = answer.ballot;
    if (vote && seen?.id === vote.id) {
      if (seen.state !== vote.state) markScreenChange(); // 「锁定」变成「记入」：连点的第二下不能落在上面
      vote.state = seen.state;
      vote.hands = readHands(seen.hands);
      if (seen.state === "locked") vote.want = "locked";
    } else if (vote?.state) {
      vote = null;
      notice = "这次举手已经在别处结束了。";
      markScreenChange();
      save();
    }
    adopt();
  }

  /** 对局改过以后，哪些不再算数。 */
  function check() {
    if (!floor) return;
    if (want && want !== today()) want = 0;
    // 已经记进对局、上次没能告诉服务器的：补报一次，不再问说书人。
    const record = getDayRecord(game(), today() || Number(game().phaseNumber) || 1);
    for (const { id } of floor.calls) if (record?.nominations.some((item) => item.id === nominationIdOf(id))) answers.set(id, true);
    if (!vote) return;
    if (vote.day !== today()) return endVote("cancel");
    const nomination = findNomination(game(), vote);
    if (!nomination || playerAt(nomination.nomineeSeat)?.id !== vote.target) endVote("cancel", "这条提名改过了，刚才的举手已经取消。要的话请重新开始。");
  }

  /** 下一件要告诉服务器的事：{ action, payload, done(answer) }；都一样了就没有。 */
  function nextWrite() {
    if (!floor) return null;
    for (const [id, ok] of answers) {
      const from = playerOf(floor.calls.find((call) => call.id === id)?.player);
      return { action: "answer", payload: { id, ok }, done({ was }) {
        answers.delete(id);
        if (ok && was === "withdrawn") notice = `${from ? from.seat + "号" : "他"}刚好收回了提名，但这条已经记进对局。不算的话请删掉它。`;
      } };
    }
    for (const [id, action] of ends) return { action, payload: { id }, done() { ends.delete(id); save(); } };
    if (vote && !vote.state) {
      const { id, day, nomination, caller, target, exile } = vote;
      return { action: "ballot", payload: { id, day, nomination, caller, target, exile }, done({ refused }) {
        if (!refused || vote?.id !== id) return;
        vote = null;
        adopt();
        save();
        notice = { busy: "上一次举手还没有结束，请先处理它。", changed: "圆桌上还没有这名玩家，请过几秒再试。", night: "圆桌还没有更新到今天，请过几秒再试。" }[refused]
          || "没有开始，请再试一次。";
      } };
    }
    if (vote?.want === "locked" && vote.state === "open") return { action: "lock", payload: { id: vote.id }, done() {} };
    if (!want) return floor.open ? { action: "close", payload: {}, done() {} } : null;
    const marks = describeMarks(game(), want);
    const text = JSON.stringify(marks);
    return floor.open && text === sentMarks ? null : { action: "open", payload: { day: want, marks }, done({ refused }) {
      if (refused) want = 0;
      else sentMarks = text;
      if (refused) notice = "圆桌还没有更新到今天，请过几秒再试。";
    } };
  }

  function failed(error) {
    if (room.isMissing(error)) {
      missing = true;
      return;
    }
    failures += 1;
    nextAt = Date.now() + Math.min(PACE_MS * 2 ** (failures - 1), WAIT_MAX_MS);
  }

  async function run() {
    if (writing || !canRun()) return;
    writing = true;
    try {
      while (canRun()) {
        check();
        const next = Date.now() >= nextAt && nextWrite();
        if (!next) break;
        const ticket = ++issued;
        const answer = await room.write("room_floor", next.action, next.payload);
        if (!room.isActive()) return;
        failures = 0;
        if (answer.superseded || answer.stale) {
          apply(answer, ticket);
          nextAt = Date.now() + VOTING_MS;
          break;
        }
        if (answer.refused === "night" && today() && nights < NIGHT_TRIES) {
          nights += 1;
          nextAt = Date.now() + VOTING_MS;
          room.sync();
          break;
        }
        nights = 0;
        apply(answer, ticket);
        next.done(answer);
        refresh();
      }
    } catch (error) {
      failed(error);
      if (!missing) room.lost(error);
    } finally {
      writing = false;
      refresh();
      schedule();
    }
  }

  async function list() {
    if (listing || writing) return;
    listing = true;
    listedAt = Date.now();
    const ticket = ++issued;
    try {
      const answer = await room.call("room_floor", { action: "list", invitation: room.invitation(), payload: {} });
      failures = 0;
      apply(answer, ticket);
    } catch (error) {
      failed(error); // 房间没了、登录退出：同步圆桌时会知道，由那边来说
    } finally {
      listing = false;
      tick();
      refresh();
    }
  }

  const gap = () => pace || (vote?.state === "open" ? VOTING_MS : PACE_MS);
  const isBusy = () => Boolean(want || vote || answers.size || ends.size || (today() && floor?.calls.length));

  function schedule() {
    clearTimeout(timer);
    if (canRun() && isBusy()) timer = setTimeout(tick, Math.max(nextAt - Date.now(), Math.min(gap(), VOTING_MS), 50));
  }

  /** 有要告诉服务器的就去说，到时间了就看一眼。说书人没有用这个功能时，每个页面只问一次。 */
  function tick() {
    if (!canRun()) return;
    check();
    if (Date.now() < nextAt || writing) return schedule();
    if (nextWrite()) return void run();
    const isWanted = floor ? isBusy() : today() && room.seats().some((seat) => seat.claim);
    if (isWanted && Date.now() - listedAt >= gap() - 100) return void list();
    schedule();
  }

  // -------------------------------------------------------------------------------------------------
  // 说书人点了什么

  const actions = {
    open() { want = today(); },
    close() { want = 0; },
    take({ call: id }) {
      const call = floor.calls.find((item) => item.id === id);
      if (!call || answers.has(id)) return;
      const [from, to] = [playerOf(call.player), playerOf(call.target)];
      if (!from || !to) {
        notice = "这两个人里有人已经不在这一局里了，没有记。";
        return;
      }
      answers.set(id, true);
      markScreenChange();
      addPhoneNomination(today(), { id: nominationIdOf(id), nominatorSeat: from.seat, nomineeSeat: to.seat });
    },
    decline({ call: id }) {
      if (!floor.calls.some((item) => item.id === id) || answers.has(id)) return;
      answers.set(id, false);
      markScreenChange();
    },
    start({ nomination: id }) {
      const nomination = findNomination(game(), { day: today(), nomination: id });
      const target = playerAt(nomination?.nomineeSeat);
      if (vote || !target) return;
      vote = {
        id: createUuid(), day: today(), nomination: id, caller: playerAt(nomination.nominatorSeat)?.id || null, target: target.id,
        exile: isExileNomination(game(), nomination), want: "open", state: "", hands: new Map(),
        // 已经手动记过的票留着。
        picks: new Map((nomination.voterSeats || []).map((seat) => [playerAt(seat)?.id, true])),
      };
      markScreenChange();
      save();
      refresh();
      document.querySelector?.('[data-room-votes="panel"]')?.scrollIntoView?.({ block: "nearest" });
    },
    pick({ player: id }) {
      const row = vote && planVotes(game(), vote, room.seats()).find(({ player }) => player.id === id);
      if (!row) return;
      vote.picks.set(id, !row.up);
      save();
    },
    lock() { if (vote?.state === "open") vote.want = "locked"; },
    /** 断网了：照最后看到的样子手动记，连上以后再告诉服务器。 */
    local() { if (vote) { vote.isLocal = true; markScreenChange(); } },
    record() {
      if (!vote || !(vote.isLocal || vote.state === "locked")) return;
      const { day, nomination } = vote;
      const seats = planVotes(game(), vote, room.seats()).filter(({ up }) => up).map(({ player }) => player.seat);
      endVote("finish", `已记入 ${seats.length} 票。`);
      setNominationVoters(day, nomination, seats);
    },
    cancel() {
      if (!vote) return;
      const isUsed = vote.picks.size || [...vote.hands.values()].some(({ up }) => up);
      if (isUsed && !window.confirm("取消这次举手？已经举了的要重新举。")) return;
      endVote("cancel");
    },
  };

  // -------------------------------------------------------------------------------------------------
  // 画

  function renderCalls() {
    const rows = floor.calls.filter(({ id }) => !answers.has(id)).map(({ id, player, target }) => {
      const [from, to] = [playerOf(player), playerOf(target)];
      if (!from || !to) return "";
      const warns = warnings(game(), today(), from, to);
      const data = ` data-call="${html(id)}"`;
      return `<li><p><strong>${isTravellerPlayer(to) ? "流放 · " : ""}${html(seatLabel(from))} → ${html(seatLabel(to))}</strong>
        ${warns.length ? `<span class="room-votes-warn">${html(warns.join("，"))}</span>` : ""}</p>
        ${button("take", "确认", { kind: "primary", data, key: ":" + html(id) })}${button("decline", "不采用", { data, key: ":" + html(id) })}</li>`;
    }).join("");
    return rows ? `<ul class="room-votes-calls" aria-label="待确认的手机提名">${rows}</ul>` : "";
  }

  function renderVote() {
    const nomination = findNomination(game(), vote);
    if (!nomination) return "";
    const rows = planVotes(game(), vote, room.seats());
    const count = rows.filter(({ up }) => up).length;
    const needed = vote.exile ? getExileThreshold(game(), vote.day) : getDayExecutionThreshold(game(), vote.day);
    const isDone = vote.isLocal || vote.state === "locked";
    const isLocking = !isDone && vote.want === "locked";
    const blank = rows.filter(({ hand, pick }) => !hand && pick === undefined).map(({ player }) => player);
    return `<section class="room-vote" aria-label="手机举手">
      <h4>${vote.exile ? "流放举手" : "手机举手"}：${nomination.nominatorSeat ? nomination.nominatorSeat + "号 → " : ""}${html(seatLabel(playerOf(vote.target)))}</h4>
      <p class="room-vote-count">${isDone ? vote.isLocal ? "手动记" : "已锁定" : isLocking ? "正在锁定…" : vote.state ? "正在举手" : "正在开始…"} · <b>${count} 票</b> / 需 ${needed}</p>
      <ol>${rows.map(renderChip).join("")}</ol>
      ${blank.length ? `<p>${seatNumbers(blank)}要看桌上：举了手的请点一下。</p>` : ""}
      <p>${isDone ? "核对后再记入，记入以后也能改。" : "点座位可以改成你看到的样子。"}</p>
      <div class="room-votes-row">
        ${isDone ? button("record", `记入 ${count} 票`, { kind: "primary" }) : button("lock", "锁定", { kind: "primary", disabled: isLocking || !vote.state })}
        ${!isDone && failures > 1 ? button("local", "改为手动记") : ""}
        ${button("cancel", "取消这次举手")}
      </div>
    </section>`;
  }

  function draw(slot, nominationId) {
    if (!canUse()) return "";
    if (slot === "row") {
      if (vote) return vote.nomination === nominationId ? "<p>正在用手机举手，在下面核对。</p>" : "";
      return room.seats().some((seat) => seat.claim) ? button("start", "手机举手", { data: ` data-nomination="${html(nominationId)}"`, key: ":" + html(nominationId) }) : "";
    }
    const calls = floor.calls.filter(({ id }) => !answers.has(id)).length;
    if (slot === "note") {
      const words = [calls ? `${calls} 条手机提名待确认` : "", vote ? "手机举手还没记入" : ""].filter(Boolean);
      return words.length ? `<p class="room-votes-warn">${words.join("，")}。</p>` : "";
    }
    if (!room.seats().some((seat) => seat.claim) && !isBusy()) return "";
    const isOpening = want && !floor.open;
    return `<div class="room-votes-row"><p>手机提名：${want ? isOpening ? "正在开放…" : "已开放" : "没有开放"}</p>
      ${want ? button("close", "停止") : button("open", "开放手机提名")}</div>
      ${renderCalls()}${vote ? renderVote() : ""}
      <p role="status" class="room-votes-said">${html([failures > 1 ? "连不上服务器，正在重试。" : "", notice].join(""))}</p>`;
  }

  const tool = {
    gameId, draw,
    isVoting: (nominationId) => canUse() && vote?.nomination === nominationId,
    act(action, data) {
      if (!canUse() || !actions[action] || (isScreenSettling() && action !== "pick")) return;
      if (room.isOutdated()) {
        notice = "另一个页面改过这份笔记，本页不是最新的。请刷新页面。";
        return refresh();
      }
      notice = "";
      check();
      actions[action](data);
      check();
      refresh();
      void run();
    },
  };
  setVoteTool(tool);

  return {
    /** 圆桌同步成功之后，host.js 每隔两秒叫一次。 */
    synced: tick,
    refresh,
    /** 刚由这个页面接手：别的页面可能做过什么，重新读一遍。 */
    reopened() {
      elsewhere = isKnown = false;
      floor = null;
      listedAt = 0;
      sentMarks = "";
      if (vote?.state) vote = null;
    },
    stop() {
      clearTimeout(timer);
      setVoteTool(null, tool);
    },
    // 以后有推送时接在这两个上：有变化了，马上看一眼；和多久看一次（0 是照平常）。
    look() {
      listedAt = 0;
      tick();
    },
    setPace(ms) { pace = ms; },
  };
}
