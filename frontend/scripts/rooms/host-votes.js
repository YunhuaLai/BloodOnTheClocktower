// 说书人端：手机提名和举手。请求的收发在 host.js，画在哪里由 votes-state.js 决定，这里是和这份迁移（room_votes）有关的部分。
//
// 手机只是代替说书人记票：提名要他确认、票要他核对过按「记入」，才写进对局；他改的永远优先。不判断谁能提名、票算不算数，只提醒。
// 这一块在「时间线」上，常当着玩家的面看，所以只写大家都知道的事：不写角色，也不因为谁的能力会影响投票而有任何不同。
//
// 对局里已经记着的票，记入时会不会变都写在画面上：换过标签页或设备、断过网、重新举手，都不能悄悄盖掉。
// 「今天」是对局真正进行到的那一天（和公共圆桌一样），不是说书人正在回看的那一天。
//
// 要做的事都先记成「想要的样子」（want、vote、answers、ends），再由 run() 一件一件告诉服务器，直到它那里也一样：
// 断网、超时、重复点击、刷新页面都不会记两次。
import { getActiveGame } from "../notes-state.js";
import { getExileThreshold, getDayExecutionThreshold, getDayRecord, isExileNomination } from "../notes/notes-day-records.js";
import { isDeadVoterOnDay, isGhostVoteUsed } from "../notes/notes-death.js";
import { addPhoneNomination, setNominationVoters } from "../notes/notes-game-actions.js";
import { isTravellerPlayer } from "../notes/notes-core.js";
import { actualPhase, phaseIndex } from "../notes/notes-replay.js";
import { isScreenSettling, markScreenChange } from "../notes/notes-storyteller-tap-guard.js";
import { createUuid, escapeHtml as html } from "../utils.js";
import { refreshVotes, setVoteTool } from "./votes-state.js";

const PACE_MS = 2000;
const VOTING_MS = 1000; // 正在举手时看得勤一点
const CHECK_MS = 15000; // 有变化会有通知时，隔这么久核对一次
const CHECK_VOTING_MS = 5000;
const WAIT_MAX_MS = 16000;
const NIGHT_TRIES = 8; // 刚天亮，圆桌还没更新到今天：等它这么多秒

const nominationIdOf = (call) => "nomination-" + call;
const seatLabel = (player) => `${player.seat}号${player.name ? ` ${player.name}` : ""}`;
const seatNumbers = (players) => players.map((player) => player.seat + "号").join("、");

/** 对局进行到第几天；不是白天、对局结束了是 0。 */
export function votingDay(game) {
  const at = actualPhase(game);
  return at?.phaseType === "day" && !game.endedAt ? at.phaseNumber : 0;
}
/** 说书人正在看以前的阶段。 */
const isLookingBack = (game) => phaseIndex(game) !== phaseIndex(actualPhase(game));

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
 * up 是现在算不算一票：说书人点过的以他为准（pick）；再看手机；没用手机的，对局里已经记着就照旧算（isRecorded）。
 * 死人票已经用在别处的先不算（spent），要他点一下。
 */
export function planVotes(game, vote, seats) {
  const players = [...game.players].sort((left, right) => left.seat - right.seat);
  const after = players.findIndex((player) => player.id === vote.target) + 1;
  const claimed = new Set(seats.filter((seat) => seat.claim).map((seat) => seat.player));
  const recorded = new Set(votersOf(findNomination(game, vote)));
  return [...players.slice(after), ...players.slice(0, after)].map((player) => {
    const hand = vote.hands.get(player.id);
    const pick = vote.picks.get(player.id);
    const dead = isDeadVoterOnDay(player, vote.day);
    const isRecorded = recorded.has(String(player.seat));
    const spent = !vote.exile && dead && isGhostVoteUsed(game, player) && !isRecorded;
    return { player, hand, pick, dead, spent, isRecorded, isClaimed: claimed.has(player.id), up: pick ?? (hand ? hand.up && !spent : isRecorded) };
  });
}

function findNomination(game, { day, nomination }) {
  return getDayRecord(game, day)?.nominations.find((item) => item.id === nomination);
}

const votersOf = (nomination) => (nomination?.voterSeats || []).map(String);

/** 画着的是哪几票、对局里原来是哪几票：按「记入」的时候要一模一样才记。 */
const describePlan = (rows, had) => rows.filter(({ up }) => up).map(({ player }) => player.seat).join() + "|" + had.join();

const describeRow = ({ hand, pick, spent, isClaimed, isRecorded, up }) => (pick !== undefined ? up ? "手动 · 计票" : "手动 · 不计"
  : !hand ? isRecorded ? "原来有票" : isClaimed ? "手机没收到" : "没用手机"
    : hand.up && spent ? "举手 · 票已用" : (hand.up ? "举手" : "没举") + (isRecorded && !up ? " · 原来有票" : hand.fresh ? " · 刚改过" : ""));

/** 对局里这条提名已经记着票时，写明记入以后会变成什么。 */
function renderChange(rows, had, count) {
  if (!had.length) return "";
  const before = had.map((seat) => ({ seat }));
  const lost = before.filter(({ seat }) => !rows.some(({ player, up }) => up && String(player.seat) === seat));
  const added = rows.filter(({ up, isRecorded }) => up && !isRecorded).map(({ player }) => player);
  const changes = [lost.length ? "去掉 " + seatNumbers(lost) : "", added.length ? "加上 " + seatNumbers(added) : ""].filter(Boolean).join("，");
  return `<p${lost.length ? ' class="room-votes-warn"' : ""}>对局里已经记着 ${had.length} 票：${seatNumbers(before)}。${changes ? `记入后变成 ${count} 票：${changes}` : "记入后不变"}。</p>`;
}

function renderChip(row) {
  const { player, dead, up, hand, pick } = row;
  const text = describeRow(row);
  const asks = pick === undefined && (hand ? hand.fresh || (hand.up && row.spent) || (row.isRecorded && !up) : !row.isRecorded);
  return `<li><button type="button" class="room-vote-chip${up ? " is-up" : ""}${asks ? " is-asking" : ""}" aria-pressed="${up}"
    aria-label="${html(`${seatLabel(player)}${dead ? "，已死亡" : ""}，${text}`)}" data-notes-action="votes-pick" data-player="${html(player.id)}"
    data-focus-key="vote-pick:${html(player.id)}"><b>${player.seat}号${dead ? " 亡" : ""}</b><small>${text}</small></button></li>`;
}

const button = (action, label, { kind = "secondary", data = "", key = "", disabled = false } = {}) =>
  `<button type="button" class="${kind}-link" data-notes-action="votes-${action}" data-focus-key="votes-${action}${key}"${data}${disabled ? " disabled" : ""}>${label}</button>`;

// 刷新之后还认得：哪一次举手说书人手动改过谁、当时是哪个页面，和还没告诉服务器的「已经记入」「取消」。只留在这个标签页里。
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
 *   page（这个页面的编号）、call、isMissing、write、invitation、isActive、live、seats、isOutdated、lost 见那里；另有 isHere()：打开着的还是这一局；isOpen()：而且没换成别的画面；
 *   hands()、showHands(isOpen)：大家看不看得到谁用手机举了手，见 host-live.js；
 *   isPushed()：有变化会有通知，通知来了叫 look()；unheard()：看到了一个该有通知的变化；
 *   sync()：现在就发布一次圆桌。
 */
export function createVotes(room, gameId) {
  let missing = false;   // 迁移还没执行：什么也不显示。刷新页面再重新试
  let elsewhere = false; // 服务器说已经由另一个页面同步了
  let floor = null;      // 服务器上次说的样子；读到过才有入口
  let isKnown = false;
  let want = 0;          // 说书人要开放手机提名的是第几天，0 是不开放
  let sentMarks = "";
  let heldBy = null;     // 这个页面接手之前，由哪个页面同步。和记着手动点过谁的是同一个，就没有别人动过
  let mayBeOpen = false; // 开放过，还没听服务器说收到「停止」。圆桌到了夜里也回答没开放，撤销回白天却又算开放，只看回答不够
  let looks = 0;         // 刚到白天（可能是撤销回来的）：以前等着确认的提名可能又出现了，再看这么多次
  let vote = null;       // 正在进行的举手：{ id, day, nomination, caller, target, exile, want, state, hands, picks, isLocal, last }
  const answers = new Map(); // 手机提名 → 采不采用
  const met = new Set();     // 见过哪些手机提名
  const ends = new Map();    // 举手 → finish / cancel
  let issued = 0, applied = 0, writing = false, listing = false;
  let listedAt = 0, nextAt = 0, failures = 0, nights = 0, timer;
  let notice = "", noticeDay = 0;

  const game = getActiveGame;
  const today = () => votingDay(game());
  // 说书人可能刚打开了另一局或回到列表，host.js 过一会儿才知道：这中间不能拿那一局的内容来判断，更不能发出去；
  // 在列表里云同步可能把这一局换成别的版本，要等他再打开时才处理，写的提示他才看得到。
  const { isHere } = room;
  const canRun = () => !missing && !elsewhere && room.isActive() && isHere() && room.live();
  const canShow = () => canRun() && Boolean(floor) && room.isOpen() && Boolean(today());
  const canUse = () => canShow() && !isLookingBack(game());
  const playerOf = (id) => game().players.find((player) => player.id === id);
  const playerAt = (seat) => game().players.find((player) => String(player.seat) === String(seat));
  const save = () => remember(room.invitation(), { ends: [...ends],
    vote: vote && { id: vote.id, page: room.page, picks: [...vote.picks], local: vote.isLocal && [...vote.hands] } });
  const refresh = () => { if (room.isActive()) refreshVotes(); };
  /** 等说书人答复的手机提名。只算今天的：没连上的时候过了一夜，手里的还是昨天的。 */
  const pendingCalls = () => (floor?.day === today() ? floor.calls.filter(({ id }) => !answers.has(id)) : []);
  const isTaken = (id) => game().dayRecords?.some(({ nominations }) => nominations?.some((item) => item.id === nominationIdOf(id)));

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

  /** 手机上刚做过的事：没见过的提名，同一次举手里有人改了。都该有通知。圆桌撤销回来时跟着回来的不算：以前见过，或者入夜时没开放。 */
  const isNews = (before, now) => (before.open && now.calls.some(({ id }) => !met.has(id)))
    || (before.ballot?.id === now.ballot?.id && now.ballot?.state === "open" && outline(before.ballot) !== outline(now.ballot));
  const outline = ({ hands }) => JSON.stringify(hands.map(({ player, up }) => [player, up]));

  /** 服务器上有一次举手、这个页面还不知道（刷新过、刚接手、别处开始的）：接着用它。 */
  function adopt() {
    const seen = floor.ballot;
    if (vote || !seen || ends.has(seen.id)) return;
    const kept = recall(room.invitation()).vote;
    const isMine = kept?.id === seen.id;
    vote = { ...seen, want: seen.state, hands: readHands(seen.hands), picks: new Map(isMine ? kept.picks : []) };
    if (isMine && kept.local) Object.assign(vote, { isLocal: true, want: "locked", last: vote.hands, hands: new Map(kept.local) });
    if (!isMine || kept.page !== heldBy) {
      notice = `这次举手${isMine ? "中途换到过别的页面" : "是在别的页面上开始的"}，那边手动点过的座位请再核对一次。`;
    }
    save();
  }

  function apply(answer, ticket) {
    if (ticket < applied || !room.isActive() || !isHere()) return;
    applied = ticket;
    if (answer.superseded) {
      elsewhere = true;
      return;
    }
    if (answer.stale) return;
    if (!isKnown) {
      isKnown = true;
      want = answer.open && answer.day === today() ? answer.day : 0;
      for (const [id, action] of recall(room.invitation()).ends || []) ends.set(id, action);
    }
    if (answer.open) mayBeOpen = true;
    if (floor && isNews(floor, answer)) room.unheard();
    for (const { id } of answer.calls) met.add(id);
    const before = pendingCalls();
    floor = answer;
    const after = pendingCalls();
    const gone = before.filter(({ id }) => !after.some((call) => call.id === id)).map(({ player }) => playerOf(player)).filter(Boolean);
    if (gone.length) notice = `${seatNumbers(gone)}的提名已经收回或失效。`;
    // 有提名等着时「+ 记一条」不悬浮（storyteller.css）：正要按它的那一下也不能落在这里。
    if (gone.length || !before.length !== !after.length) markScreenChange();
    const seen = answer.ballot;
    if (vote && seen?.id === vote.id) {
      if (seen.state !== vote.state) markScreenChange(); // 「锁定」变成「记入」：连点的第二下不能落在上面
      vote.state = seen.state;
      // 改为手动记以后，他核对的就是眼前这一份：手机上后来的样子另外写出来，不替他改。
      vote[vote.isLocal ? "last" : "hands"] = readHands(seen.hands);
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
    const day = today();
    if (day !== noticeDay) {
      if (noticeDay) notice = "";
      noticeDay = day;
      looks = day && floor.day ? 2 : 0;
    }
    if (want && want !== day) want = 0;
    // 已经记进对局、上次没能告诉服务器的：补报一次，不再问说书人。
    for (const { id } of floor.calls) if (isTaken(id)) answers.set(id, true);
    if (!vote) return;
    if (vote.day !== day) return endVote("cancel", `第 ${vote.day} 天没记入的手机举手已经取消。`);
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
    if (vote && !vote.state && !vote.isLocal) {
      const { id, day, nomination, caller, target, exile } = vote;
      return { action: "ballot", payload: { id, day, nomination, caller, target, exile }, done({ refused }) {
        if (!refused || vote?.id !== id) return;
        vote = null;
        adopt();
        save();
        markScreenChange();
        if (refused === "gone" && vote) return; // 别处又开始了一次，adopt() 已经写了
        notice = { gone: "这次举手已经在别处结束了。", busy: "上一次举手还没有结束，请先处理它。", changed: "圆桌上还没有这名玩家，请过几秒再试。", night: "圆桌还没有更新到今天，请过几秒再试。" }[refused]
          || "没有开始，请再试一次。";
      } };
    }
    if (vote?.want === "locked" && vote.state === "open") return { action: "lock", payload: { id: vote.id }, done() {} };
    if (!want) return mayBeOpen ? { action: "close", payload: {}, done() { mayBeOpen = false; } } : null;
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
    const sent = new Set();
    try {
      while (canRun()) {
        check();
        const next = Date.now() >= nextAt && nextWrite();
        if (!next) break;
        const text = JSON.stringify([next.action, next.payload]);
        if (sent.has(text)) {
          // 刚说过，服务器也回答了，还是没变成想要的样子：隔一会儿再说，不能一直发。
          nextAt = Date.now() + VOTING_MS;
          break;
        }
        sent.add(text);
        const ticket = ++issued;
        const answer = await room.write("room_floor", next.action, next.payload);
        if (!room.isActive() || !isHere()) return; // 没用上的回答，回到这一局时再问一遍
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
      if (looks) looks -= 1;
      apply(answer, ticket);
    } catch (error) {
      failed(error); // 房间没了、登录退出：同步圆桌时会知道，由那边来说
    } finally {
      listing = false;
      tick();
      refresh();
    }
  }

  const gap = () => {
    const isVoting = vote?.state === "open";
    // 刚天亮（可能是撤销回来的）、刚才没看成：没有通知会来，照旧看得勤。
    return room.isPushed() && !looks && !failures ? isVoting ? CHECK_VOTING_MS : CHECK_MS : isVoting ? VOTING_MS : PACE_MS;
  };
  const isBusy = () => Boolean(want || vote || answers.size || ends.size || pendingCalls().length);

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
    const isWanted = floor ? isBusy() || looks : today() && room.seats().some((seat) => seat.claim);
    if (isWanted && Date.now() - listedAt >= gap() - 100) return void list();
    schedule();
  }

  // -------------------------------------------------------------------------------------------------
  // 说书人点了什么

  const actions = {
    open() {
      want = today();
      mayBeOpen = true;
    },
    close() { want = 0; },
    /** 投票中途不能改：已经举了的不能变成大家都看见。 */
    public() { if (!vote) room.showHands(true); },
    private() { if (!vote) room.showHands(false); },
    take({ call: id }) {
      const call = pendingCalls().find((item) => item.id === id);
      if (!call) return;
      const [from, to] = [playerOf(call.player), playerOf(call.target)];
      if (!from || !to) {
        notice = "这两个人里有人已经不在这一局里了，没有记。";
        return;
      }
      answers.set(id, true);
      markScreenChange();
      addPhoneNomination(floor.day, { id: nominationIdOf(id), nominatorSeat: from.seat, nomineeSeat: to.seat });
    },
    decline({ call: id }) {
      if (!pendingCalls().some((item) => item.id === id)) return;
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
        picks: new Map(),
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
    /** 断网了：照最后看到的样子手动记。连上以后马上锁定，手机不能再改；还没开始的就不开始了。 */
    local() {
      if (!vote) return;
      Object.assign(vote, { isLocal: true, want: "locked" });
      markScreenChange();
      save();
    },
    record({ plan }) {
      if (!vote || !(vote.isLocal || vote.state === "locked")) return;
      const { day, nomination } = vote;
      const rows = planVotes(game(), vote, room.seats());
      if (plan !== describePlan(rows, votersOf(findNomination(game(), vote)))) {
        notice = "票刚刚变过，没有记。请核对后再按一次。";
        return;
      }
      const seats = rows.filter(({ up }) => up).map(({ player }) => player.seat);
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

  /** 每桌都写同一句提醒，不看魔典里有没有这样的角色。 */
  function renderHands() {
    const hands = room.hands();
    if (!hands) return "";
    const { isOpen, isSending, isFailing } = hands;
    return `<div class="room-votes-row"><p>手机举手：${isOpen ? "大家都看得到" : "只有你看得到"}${isFailing ? "。连不上服务器，正在重试" : isSending ? "，正在改…" : ""}</p>
      ${vote ? "" : button(isOpen ? "private" : "public", isOpen ? "改为只有我看得到" : "让大家都看得到", { disabled: isSending })}</div>
      ${vote ? "" : "<p>有闭眼投票、票数保密的角色时不要打开，例如街头风琴手。举手的中途不能改。</p>"}`;
  }

  function renderCalls() {
    const rows = pendingCalls().map(({ id, player, target }) => {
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

  /** 改为手动记以后，手机上最后和他眼前不一样的座位。他点过的照他的，不用再说；死人票用过的也写，算不算由他点。 */
  function describeLate(rows) {
    return rows.flatMap(({ player, hand, pick, isRecorded }) => {
      const last = vote.last.get(player.id);
      const isSame = !last || last.up === (hand ? hand.up : isRecorded);
      return isSame || pick !== undefined ? [] : player.seat + (last.up ? "号举手" : "号没举");
    }).join("，");
  }

  function renderVote() {
    const nomination = findNomination(game(), vote);
    if (!nomination || !playerOf(vote.target)) return ""; // 刚删掉提名、移除旅行者：下一次 check() 就取消
    const rows = planVotes(game(), vote, room.seats());
    const count = rows.filter(({ up }) => up).length;
    const had = votersOf(nomination);
    const needed = vote.exile ? getExileThreshold(game(), vote.day) : getDayExecutionThreshold(game(), vote.day);
    const isDone = vote.isLocal || vote.state === "locked";
    const isLocking = !isDone && vote.want === "locked";
    const late = vote.last ? describeLate(rows) : "";
    const blank = rows.filter(({ hand, pick, isRecorded }) => !hand && pick === undefined && !isRecorded).map(({ player }) => player);
    return `<section class="room-vote" aria-label="手机举手">
      <h4>${vote.exile ? "流放举手" : "手机举手"}：${nomination.nominatorSeat ? nomination.nominatorSeat + "号 → " : ""}${html(seatLabel(playerOf(vote.target)))}</h4>
      <p class="room-vote-count">${isDone ? vote.isLocal ? "手动记" : "已锁定" : isLocking ? "正在锁定…" : vote.state ? "正在举手" : "正在开始…"} · <b>${count} 票</b> / 需 ${needed}</p>
      <ol>${rows.map(renderChip).join("")}</ol>
      ${blank.length ? `<p>${seatNumbers(blank)}要看桌上：举了手的请点一下。</p>` : ""}
      ${late ? `<p class="room-votes-warn">手机上最后和这里不一样：${late}。票没有跟着变，要改请点座位。</p>` : ""}
      ${renderChange(rows, had, count)}
      <p>${isDone ? "核对后再记入，记入以后也能改。" : "点座位可以改成你看到的样子。"}</p>
      <div class="room-votes-row">
        ${isDone ? button("record", `记入 ${count} 票`, { kind: "primary", data: ` data-plan="${html(describePlan(rows, had))}"` }) : button("lock", "锁定", { kind: "primary", disabled: isLocking || !vote.state })}
        ${!isDone && failures > 1 ? button("local", "改为手动记") : ""}
        ${button("cancel", "取消这次举手")}
      </div>
    </section>`;
  }

  function draw(slot, nominationId) {
    if (!canShow()) return "";
    const isBack = isLookingBack(game());
    if (slot === "row") {
      if (vote) return vote.nomination === nominationId ? `<p>正在用手机举手，${isBack ? `请回到第 ${today()} 天` : "在下面"}核对。</p>` : "";
      // 只有今天的提名能举手，补记以前的白天时不画。
      const canStart = !isBack && findNomination(game(), { day: today(), nomination: nominationId }) && room.seats().some((seat) => seat.claim);
      return canStart ? button("start", "手机举手", { data: ` data-nomination="${html(nominationId)}"`, key: ":" + html(nominationId) }) : "";
    }
    const calls = pendingCalls().length;
    const words = [calls ? `${calls} 条手机提名待确认` : "", vote ? "手机举手还没记入" : ""].filter(Boolean).join("，");
    if (isBack) return words ? `<p class="room-votes-warn">第 ${today()} 天：${words}。请回到那一天处理。</p>` : "";
    if (slot === "note") return words ? `<p class="room-votes-warn">${words}。</p>` : "";
    if (!room.seats().some((seat) => seat.claim) && !isBusy()) return "";
    const isOpening = want && !floor.open;
    return `<div class="room-votes-row"><p>手机提名：${want ? isOpening ? "正在开放…" : "已开放" : "没有开放"}</p>
      ${want ? button("close", "停止") : button("open", "开放手机提名")}</div>
      ${renderHands()}${renderCalls()}${vote ? renderVote() : ""}
      <p role="status" class="room-votes-said">${html([failures > 1 ? "连不上服务器，正在重试。" : "", notice].join(""))}</p>`;
  }

  const tool = {
    gameId, draw,
    isVoting: (nominationId) => canShow() && vote?.nomination === nominationId,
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
    /** 刚由这个页面接手：别的页面可能做过什么，重新读一遍。before 是之前那个页面，换到过别的设备就没有。 */
    reopened(before) {
      heldBy = before;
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
    /** 说书人要看到的一句。 */
    say(text) {
      notice = text;
      refresh();
    },
    /** 有变化了，马上看一眼。 */
    look() {
      listedAt = 0;
      tick();
    },
  };
}
