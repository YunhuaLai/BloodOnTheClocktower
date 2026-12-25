// 玩家手机上的提名和举手：说书人开放以后才有，贴在屏幕下边，不挤开上面按住的按钮。
//
// 只代替举手，不代替说书人：算不算数由他定。这里只写大家都知道的事，每个座位的规则和说法都一样，不因为谁的能力会影响投票而不同；
// 服务器也只告诉手机自己的提名和自己的手。
import { isScreenSettling, markScreenChange } from "../notes/notes-storyteller-tap-guard.js";
import { createUuid } from "../utils.js";

const LATE_MS = 15000; // 「没赶上」这句话留多久
const RETRY_MS = 1000; // 没送到：隔这么久再试，之后越来越慢，最慢四秒

export const VOTES = `<section class="room-ballot" data-votes hidden>
    <p data-votes-title></p>
    <button type="button" class="room-ballot-hand" data-votes-hand>举手</button>
    <div class="room-ballot-pick" data-votes-pick><select data-votes-select aria-label="用手机提名谁"></select>
      <button type="button" data-votes-send disabled>提名</button></div>
    <button type="button" data-votes-withdraw hidden>收回提名</button>
    <p role="status" data-votes-note></p>
  </section>`;

const say = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/**
 * find：按 data-… 取页面上的一块。ask(action, payload)：用坐下时的身份问一次，回答已经用到页面上（take 已经叫过），返回回答。
 */
export function createVotes(find, ask) {
  const [section, title, hand, pick, select, send, withdraw, note] = ["votes", "votes-title", "votes-hand", "votes-pick", "votes-select", "votes-send", "votes-withdraw", "votes-note"].map(find);
  let me = null, floor = null, board = null, layout = 0;
  let hands = null;      // 举着手的几号，说书人让大家都看得到时才有
  let want = null;       // 按下去、服务器还没说收到的：{ ballot, up }
  let sending = false, asking = false, failures = 0, timer;
  let unheard = null;    // 送出去、没等到回答的那一次改的是哪一版：{ ballot, version }。它可能已经生效了
  let draft = null;      // 发过、没等到回答的那次提名：{ id, seat, name }。再按一次还是同一次
  let said = "", saidUntil = 0; // 说给他听的一句，过一会儿自己消失
  let shownPlayers, shownAs = "";
  let stopped = false;

  const nameOf = (seat) => {
    const name = board.players.find((player) => player.seat === seat)?.name;
    return `${seat} 号${name ? " " + name : ""}`;
  };
  const tell = (text) => {
    said = text;
    saidUntil = Date.now() + LATE_MS;
  };
  const isOpen = () => floor?.ballot?.state === "open";
  // 写明是坐在哪里按的：路上耽搁了，到的时候已经换了座位，服务器就不认。
  const act = (action, payload) => ask(action, { ...payload, claim: me.claim });
  const isRaised = () => (want?.ballot === floor.ballot.id ? want.up : floor.ballot.up);

  /** 每次看到房间都叫一次。floor 没有：数据库还没有这个功能，或者连的是旧接口。 */
  function take(mine, seen) {
    if (mine?.claim !== me?.claim) want = draft = null;
    const before = floor?.ballot;
    me = mine;
    ({ board, layout } = seen);
    hands = seen.hands || (seen.lines ? false : null); // 只有 notes_room_visit 的回答带 lines，也只有它会说公开没公开
    floor = mine ? seen.floor || null : null;
    const ballot = floor?.ballot;
    if (ballot && ballot.id !== before?.id) {
      said = "";
      failures = 0;
    }
    if (want && ballot?.id !== want.ballot) {
      // 已经记入或取消了，问不到这只手最后是什么样子：可能早就送到，只是回答丢了。
      tell("刚才的举手已经结束，你最后按的那一下没有确认送到。请当面和说书人核对。");
      want = null;
    } else if (want && ballot.state !== "open") {
      if (ballot.up !== want.up) tell("没赶上说书人锁定，刚才那一下没有算进去。请当面告诉他。");
      want = null;
    } else if (want && ballot.up === want.up && !sending && !(unheard?.ballot === ballot.id && unheard.version === ballot.version)) {
      want = null; // 已经是他要的样子。没等到回答的那一次改的正是这一版时不算：它可能还在路上，要照样送一次，把版本顶上去
    }
    if (draft && floor?.call?.id === draft.id) {
      draft = null; // 其实送到了
      said = "";
    }
    paint();
  }

  // 按下去马上显示，再送出去；没送到就一直试到说书人锁定。连按几下只送最后的样子。
  async function flush() {
    clearTimeout(timer);
    if (sending || stopped || !want || !isOpen() || want.ballot !== floor.ballot.id) return;
    const { ballot, up } = want;
    const { version } = floor.ballot;
    sending = true;
    paint();
    let refused, isLost = false;
    try {
      ({ refused } = (await act("hand", { ballot, up, version })).floor || {});
    } catch { isLost = true; }
    sending = false;
    failures = isLost ? failures + 1 : 0;
    if (isLost) unheard = { ballot, version };
    if (stopped) return;
    if (want?.ballot === ballot && !isLost) {
      if (refused === "stale" && unheard?.ballot === ballot && floor.ballot?.version === unheard.version + 1) {
        unheard = null; // 改过它的就是没等到回答的那一次：照现在的版本再送一遍
      } else if (refused === "stale") {
        // 另一个标签页刚改过：以现在看到的为准，要改再按一次。
        want = null;
        tell("这个座位刚在另一个页面上改过，请看现在的样子对不对。");
      } else if (want.up === up) want = null;
    }
    paint();
    if (want) timer = setTimeout(flush, isLost ? RETRY_MS * Math.min(2 ** (failures - 1), 4) : 0);
  }

  hand.onclick = () => {
    if (!isOpen() || isScreenSettling()) return;
    said = "";
    want = { ballot: floor.ballot.id, up: !isRaised() };
    paint();
    void flush();
  };

  const REFUSED = {
    seat: "你已经不在这个座位上了。", closed: "说书人已经停止手机提名，请当面提。", changed: "座位刚调整过，请核对后重新选。",
    pending: "你上一次提名已经送到了，要换人请先收回。", many: "今天提名的次数太多了，请当面提。", late: "说书人已经答复了这次提名。",
  };
  async function work(run) {
    if (asking || stopped || isScreenSettling()) return;
    asking = true;
    said = "";
    paint();
    try {
      const { floor: seen } = await run();
      if (seen?.refused) tell(REFUSED[seen.refused] || "没有成功，请再试一次。");
    } catch {
      tell("没有确认送到，请再按一次；不会重复。");
    }
    asking = false;
    if (!stopped) paint();
  }
  send.onclick = () => {
    const seat = Number(select.value);
    const player = board?.players.find((item) => item.seat === seat);
    if (!player || !floor?.open) return;
    const name = player.name || "";
    if (draft?.seat !== seat || draft.name !== name) draft = { id: createUuid(), seat, name };
    return work(async () => {
      const seen = await act("nominate", { ...draft, day: board.number, layout: layout || 0 });
      if (!seen.floor?.refused) select.value = "";
      return seen;
    });
  };
  withdraw.onclick = () => {
    const { call } = floor || {};
    if (call?.state === "pending") return work(() => act("withdraw", { id: call.id }));
  };
  select.onchange = () => { said = ""; paint(); };

  // -------------------------------------------------------------------------------------------------
  // 画

  function paintPick(marks) {
    const players = JSON.stringify([layout, marks, me.seat, board.players.map(({ seat, name }) => [seat, name])]);
    if (players === shownPlayers) return;
    const chosen = shownPlayers && JSON.parse(shownPlayers)[0] === layout ? select.value : "";
    shownPlayers = players;
    const about = (seat) => (marks.travellers.includes(seat) ? "（旅行者，发起流放）" : marks.of.includes(seat) ? "（今天已被提名过）" : seat === me.seat ? "（你自己）" : "");
    select.replaceChildren(new Option("手机提名：选人", ""), ...board.players.map(({ seat }) => new Option(nameOf(seat) + about(seat), seat)));
    select.value = chosen;
  }

  // 公共圆桌上当天的处决和流放马上写死亡，但他们这一天还照活人提名和投票，和说书人那边的算法一样。
  const mySeat = () => {
    const { dead = false, vote = false, today = false } = board.players.find((player) => player.seat === me.seat) || {};
    return { dead: dead && !today, vote };
  };

  // 每个座位都写，举之前就看得到。不知道时不写。
  const describeAudience = () => (hands === null ? "" : !hands ? "只有说书人看得到谁举了手。"
    : "大家都看得到谁举了手" + (hands.length ? `：${hands.join("、")} 号。` : "，现在还没有人。"));

  function describeBallot({ from, to, exile, state, up }) {
    const { dead, vote } = mySeat();
    const isUp = isRaised();
    if (state !== "open") return `已锁定：你${up ? "举了手" : "没有举手"}。`;
    if (want && failures > 1) return isUp ? "举手还没有送到，正在重试。请当面举手。" : "放下还没有送到，正在重试。请当面告诉说书人。";
    if (want) return `${isUp ? "举手" : "放下"}正在送出…`;
    const ghost = !dead || exile ? "" : vote ? "你已死亡，举手会用掉死人票。" : "你的死人票已经用过了，先问说书人。";
    return (isUp ? "你举着手，锁定之前可以放下。" : "你没有举手。") + describeAudience() + ghost;
  }

  function describeCall(call, marks) {
    const { dead } = mySeat();
    const seat = Number(select.value);
    if (call?.state === "pending") return "等说书人确认，确认了才算。";
    return [
      call?.state === "taken" ? `说书人已记下：${nameOf(call.to)}。` : call?.state === "declined" ? `说书人没有采用上一次提名（${nameOf(call.to)}），可以重新提。` : "",
      marks.travellers.includes(seat) ? "" : dead ? "你已死亡，通常不能提名，先问说书人。" : marks.by.includes(me.seat) ? "你今天已经提名过，通常不能再提。" : "",
    ].join("");
  }

  function paint() {
    const { open, ballot, call, marks = { by: [], of: [], travellers: [] } } = floor || {};
    const isSaying = Boolean(said) && Date.now() < saidUntil;
    const isPending = !ballot && call?.state === "pending";
    section.hidden = !me || !(open || ballot || isPending || (floor && isSaying));
    // 按钮原地换成了别的：连点的第二下、正要按「提名」的那一下，不能落在刚冒出来的按钮上。
    const as = section.hidden ? "" : ballot ? ballot.id : isPending ? "pending" : "pick";
    if (as !== shownAs) markScreenChange();
    shownAs = as;
    if (section.hidden) return;
    hand.hidden = !ballot;
    pick.hidden = Boolean(ballot) || !open || isPending;
    withdraw.hidden = !isPending;
    withdraw.disabled = asking;
    if (ballot) {
      const from = ballot.from ? nameOf(ballot.from) : "";
      say(title, ballot.exile ? `流放 ${nameOf(ballot.to)}${from ? `（${from} 发起）` : ""}` : `${from ? from + " 提名 " : "表决 "}${nameOf(ballot.to)}`);
      const isUp = isRaised();
      say(hand, isUp ? "放下手" : ballot.exile ? "举手支持流放" : "举手");
      hand.className = "room-ballot-hand" + (isUp ? " is-up" : "");
      hand.disabled = ballot.state !== "open";
      say(note, isSaying ? said + (isOpen() ? describeAudience() : "") : describeBallot(ballot));
      return;
    }
    if (!open && !isPending) {
      say(title, "");
      return say(note, said);
    }
    if (open) paintPick(marks);
    say(title, isPending ? `你${marks.travellers.includes(call.to) ? "发起流放" : "提名了"} ${nameOf(call.to)}` : "");
    const seat = Number(select.value);
    say(send, marks.travellers.includes(seat) ? "发起流放" : "提名");
    send.disabled = asking || !seat;
    say(note, isSaying ? said : asking ? "正在送出…" : describeCall(call, marks));
  }

  return {
    take,
    /** 正在举手：看得勤一点。 */
    isVoting: () => Boolean(me) && isOpen(),
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
