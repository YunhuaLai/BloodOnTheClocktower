// 在「多人房间」面板上点一个有人的座位：他是怎么认领的、身份发得怎么样了，和重发、撤回、释放。
//
// 单独一个框：面板上有给玩家扫的二维码，谁收到过、谁看过不能写在那里（docs/rooms.md）。
import { markNewScreen } from "../double-tap.js";
import { icon } from "../icons.js";
import { escapeHtml as html } from "../utils.js";
import { claimedBy, seatName } from "./host-letters.js";

const render = (seat) => `<header class="room-panel-head">
    <button type="button" class="notes-icon-button" data-seat-close aria-label="返回多人房间">${icon("back")}</button>
    <h2 tabindex="-1" autofocus><span class="notes-own-name">${html(seatName(seat))}</span></h2></header>
  <div class="room-body">
    <p>${claimedBy(seat)}</p>
    <p class="room-seat-letter" data-seat-letter hidden></p>
    <p data-seat-waiting hidden>一直写着「手机还没收到」的，请他刷新页面；还不行就当面给他看。</p>
    <p role="status" data-seat-result></p>
  </div>
  <div class="room-panel-end">
    <button type="button" class="is-main" data-seat-send hidden></button>
    <button type="button" data-seat-recall hidden>撤回</button>
    <button type="button" data-seat-release>释放</button></div>`;

const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/**
 * 打开一个座位，返回 { claim, paint(letter), say(text, short), close }。letter 同 host.js 的 letterOf，没有这个功能、笔记遮着的时候是空的。
 * send 和 release 先关掉这个框再叫；recall 留着，结果用 say 写在这里。
 */
export function openSeat(seat, { send, recall, release, closed }) {
  const box = document.createElement("dialog");
  box.className = "notes-room room-send room-seat-box";
  box.innerHTML = render(seat);
  document.body.append(box);
  const find = (selector) => box.querySelector(selector);
  let isOpen = true;
  let brief = ""; // 上次的结果，不写他看没看过
  let hadSent = false; // 开着的时候写过「撤回」
  // 关掉就整个拿走：谁收到过不留在页面里。
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    box.close();
    box.innerHTML = "";
    box.remove();
    markNewScreen(); // 它的返回下面是面板的返回
    closed();
  };
  box.onclose = close;
  find("[data-seat-close]").onclick = close;
  find("[data-seat-send]").onclick = () => { close(); send(); };
  find("[data-seat-release]").onclick = () => { if (release()) close(); };
  find("[data-seat-recall]").onclick = () => recall();
  box.showModal();
  markNewScreen();
  return {
    claim: seat.claim,
    paint(letter) {
      if (!isOpen) return;
      const state = find("[data-seat-letter]");
      state.hidden = !letter;
      state.className = "room-seat-letter" + (letter ? " is-" + letter.kind : "");
      write(state, letter ? letter.text : "");
      if (!letter) write(find("[data-seat-result]"), brief);
      find("[data-seat-waiting]").hidden = !letter?.waiting;
      find("[data-seat-send]").hidden = !letter;
      write(find("[data-seat-send]"), letter?.sent ? "重发身份" : "发身份");
      const recall = find("[data-seat-recall]");
      // 按着它的时候身份没了，焦点不能掉到页面外。
      if (!letter?.sent && document.activeElement === recall) find("h2").focus();
      // 撤回成了，按钮留在原处：拿掉的话「释放」正好移到手指下。
      hadSent = Boolean(letter && (letter.sent || hadSent));
      recall.hidden = !hadSent;
      recall.disabled = !letter?.sent;
      write(recall, hadSent && !letter.sent ? "已撤回" : "撤回");
    },
    /** short：笔记遮起来以后换成的那句。写不进来（已经关了）就返回 false。 */
    say(text, short) {
      brief = short;
      if (isOpen) write(find("[data-seat-result]"), text);
      return isOpen;
    },
    close,
  };
}
