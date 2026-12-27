// 玩家手机上的「建我的对局」：把房间里的座位表带到自己的笔记里建一局。这里只读座位表、画按钮和核对框，真正建局、更新在
// own-game.js（对局页里，那边才有笔记和角色资料）。经内存传过去，不经网址：里面可能有身份。
import { escapeHtml as html } from "../utils.js";
import { readOwnGame } from "./guest-store.js";

const READY_MS = 4000; // 座位表还没准备好，隔这么久再看，之后越来越慢
const READY_MAX_MS = 60000;

export const OWN = `<div class="room-own" data-own hidden><button type="button" data-own-open>建我的对局</button>
    <p>用房间里的座位、名字和剧本建一局你自己的笔记，只有你能看到。</p></div>`;

/** 建局时用的座位表，之后变了才提醒更新。 */
export const layoutOf = ({ mine, players }) => JSON.stringify([mine.slice(0, 8), ...players.map(({ key, seat, name }) => [key.slice(0, 8), seat, name])]);

/** 这个浏览器里有没有页面正在主持这间房（host.js 的记录）。 */
function isHostedHere(invitation) {
  try {
    const key = "notes-room-page:" + invitation;
    return Number(localStorage.getItem(`${key}:${localStorage.getItem(key)}`)) > Date.now();
  } catch {
    return false;
  }
}

/** 笔记现在存到哪个空间：登录着就是账号，否则是空的（只在这个浏览器里）。 */
async function currentSpace() {
  const { readStoredNotesSession } = await import("../notes/notes-spaces.js");
  return readStoredNotesSession(localStorage)?.user.id || "";
}

// 不按住就看得到，所以收到过身份和没收到的手机要一字不差：有没有，建好以后才在对局页里说。
function describe(setup, { space, role, isElsewhere }) {
  const me = setup.players.find(({ key }) => key === setup.mine);
  const travellers = setup.players.filter(({ traveller }) => traveller).length;
  const { mode, name, short } = setup.script;
  return `<h2 tabindex="-1" autofocus>建我的对局</h2>
    <p>剧本：<b>${html(mode === "free" ? "不限剧本" : name || "自定义剧本")}</b></p>
    ${short ? "<p>说书人自选的角色很少，名单没有发过来，免得看出谁在场上。这一局会按「不限剧本」建，需要名单请当面问说书人。</p>" : ""}
    <p>${setup.players.length - travellers} 名玩家${travellers ? `，${travellers} 名旅行者` : ""}，你是<b>${html(me.seat + " 号" + (me.name ? " · " + me.name : ""))}</b></p>
    <p>${space ? "存到你登录的账号里，登录同一账号的设备都能打开。" : "存在这个浏览器里（没有登录）。换设备或清除浏览器数据后就没有了。"}</p>
    ${isElsewhere ? `<p>之前建的那一局在${space ? "没有登录时的笔记里" : "登录的账号里"}，这次会另建一局。</p>` : ""}
    ${role.isOffered ? `<p><label class="room-send-row"><input type="checkbox" data-own-role checked><span>填上说书人发给我的身份（会直接写在对局页上，看的时候留意旁边的人）</span></label></p>
    <p>每台手机上都有这一项。还没收到、还没看过的，建好以后会说一声，看过再填也可以。</p>` : ""}
    <p role="status" data-own-result></p>
    <button type="button" class="primary-link" data-own-create>建好并打开</button>
    <button type="button" data-own-cancel>取消</button>`;
}

/**
 * find：按 data-… 取页面上的一块。ask：读座位表。act：执行一个按钮（页面上同时只有一个）。role：看过的身份。
 * found：知道了数据库里有没有这个功能。
 */
export function createOwnGame(find, { invitation, ask, act, role, found }) {
  const [section, button] = [find("own"), find("own-open")];
  let missing = false;     // 迁移还没执行：在这个页面里不再试
  let setup = null;        // 最近一次读到的座位表
  let space = "";
  let claim = "", board = null, seen = "";
  let next = 0, wait = READY_MS, asking = false;
  let box = null;

  const record = () => {
    const own = readOwnGame(invitation);
    return own && own.space === space ? own : null;
  };

  function paint() {
    section.hidden = !claim || !setup;
    if (section.hidden) return;
    const own = record();
    const text = !own ? "建我的对局" : own.layout === layoutOf(setup) ? "打开我的对局" : "座位有调整，更新我的对局";
    if (button.textContent !== text) button.textContent = text;
  }

  function close() {
    if (!box) return;
    const dialog = box;
    box = null;
    dialog.onclose = null;
    dialog.close();
    dialog.remove();
  }

  async function read() {
    asking = true;
    const [asked, by] = [seen, claim];
    next = Infinity;
    try {
      const answer = await ask();
      found(true);
      if (by !== claim) return;
      if (answer.ready) {
        space = await currentSpace();
        setup = answer;
        if (asked === seen) return;
      }
    } catch (error) {
      if (error.missing) {
        missing = true;
        setup = null;
        return found(false);
      }
    } finally {
      asking = false;
      paint();
    }
    next = Date.now() + wait;
    wait = Math.min(wait * 2, READY_MAX_MS);
  }

  /** 带着座位表去对局页。withRole："declined" 是不要填。isMissing：要填，可是手上没有。 */
  async function go(withRole, isMissing = false) {
    const own = record();
    const { state } = await import("../state.js");
    state.pendingRoomGame = { invitation, space, setup, at: Date.now(), role: withRole, isRoleMissing: isMissing,
      phase: { phaseType: board.day ? "day" : "night", phaseNumber: board.number },
      // 名字只在变过之后问一次：玩家自己改过的叫法，不用每次打开都问。
      renamed: Boolean(own) && own.layout !== layoutOf(setup) };
    close();
    window.history.pushState({}, "", "/notes");
    window.dispatchEvent(new Event("popstate"));
  }

  function confirmCreate() {
    close();
    const dialog = document.createElement("dialog");
    box = dialog;
    dialog.className = "notes-room room-own-box";
    const own = readOwnGame(invitation);
    dialog.innerHTML = describe(setup, { space, role: role(), isElsewhere: Boolean(own) && own.space !== space });
    document.body.append(dialog);
    dialog.querySelector("[data-own-cancel]").onclick = dialog.onclose = close;
    dialog.querySelector("[data-own-create]").onclick = () => {
      const { content, isOffered, isFresh } = role();
      const isWanted = isOffered && dialog.querySelector("[data-own-role]").checked;
      if (isWanted && !isFresh) {
        dialog.querySelector("[data-own-result]").textContent = "身份还在重新连接，请稍等再点，或者先取消勾选。";
        return;
      }
      // 没勾选的也算问过。
      void go(isWanted ? content : isOffered ? "declined" : null, isWanted && !content);
    };
    dialog.showModal();
  }

  button.onclick = () => act(async () => {
    if (isHostedHere(invitation)) return "说书人的页面正开在这个浏览器里，在这里建对局会打断房间同步。请用你自己的手机，或另一台设备。";
    const answer = await ask();
    if (!answer.ready) return "说书人那边的座位刚有变动，请过几秒再点。";
    setup = answer;
    space = await currentSpace();
    paint();
    if (record()) await go(role().content);
    else confirmCreate();
    return "";
  }, "没有连上，请检查网络后重试。");

  return {
    /** 每次看到房间都叫一次。mine：现在的座位，没有时是空的。 */
    take(mine, data) {
      board = data.board;
      if ((mine?.claim || "") !== claim) {
        claim = mine?.claim || "";
        setup = null;
        close();
      }
      const now = JSON.stringify([claim, data.layout, board.players.map(({ seat, name }) => [seat, name])]);
      if (now !== seen) {
        seen = now;
        next = 0;
        wait = READY_MS;
      }
      paint();
      if (claim && !missing && !asking && Date.now() >= next) void read();
    },
    /** 座位表还没准备好时，最晚什么时候要再看一次房间；不用等就是无穷大。 */
    due: () => (claim && !missing && !setup ? next : Infinity),
    stop() {
      claim = "";
      setup = null;
      close();
      paint();
    },
  };
}
