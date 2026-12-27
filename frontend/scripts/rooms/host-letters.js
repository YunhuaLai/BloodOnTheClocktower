// 说书人把身份发到玩家手机上：每个座位能发什么、发得怎么样了，和发送前的核对。请求由 host.js 发。
//
// 只发玩家以为的身份（魔典里的「真实身份」）。「是X」标记（酒鬼、疯子、绮月 …）说的是他真正是谁：不发出去，也不能让发出去的
// 内容和别的座位有任何不同。核对时说书人的手机可能被旁边的人看到，所以也不写出 X 是谁。
import { markNewScreen } from "../double-tap.js";
import { getRoleBasedAlignment, getTrueAlignment, isOverlayRole, roleAlignment } from "../notes/notes-overlay-role.js";
import { getRoleByLooseName } from "../notes/notes-storyteller-actions.js";
import { isTravellerPlayer } from "../notes/notes-core.js";
import { isTravellerRole } from "../notes-claims.js";
import { typeLabels } from "../state.js";
import { escapeHtml as html } from "../utils.js";

const ALIGNMENTS = { good: "善良", evil: "邪恶" };
const PLAYER_TYPES = ["townsfolk", "outsider", "minion", "demon"];

export const seatName = ({ seat, name }) => seat + " 号" + (name ? " · " + name : "");
export const claimedBy = (seat) => (seat.team ? "小队成员本人" : "匿名认领");

/**
 * 这名玩家能收到什么：{ problem } 是发不了的原因；否则 { content, alignment } 可以直接发，
 * 带 choices（[{ value, label, alignment }]）的要说书人先选阵营，note 说明为什么。
 */
export function readRole(player, game) {
  const resolve = (name) => getRoleByLooseName(name, game);
  if (!String(player?.trueRole || "").trim()) return { problem: "还没有分配身份。" };
  const role = resolve(player.trueRole);
  if (!role) return { problem: "魔典里填的身份认不出是哪个角色，请从角色列表里选一个。" };
  if (isOverlayRole(role)) {
    return { problem: "玩家不该知道自己是这个角色。请把「真实身份」改成他以为的角色，再给他加上「是X」标记。" };
  }
  const isTraveller = isTravellerRole(role);
  if (!isTraveller && !PLAYER_TYPES.includes(role.type)) return { problem: "魔典里填的不是玩家用的角色。" };

  // 名字和服务器一样去空格、限长：对得上，才看得出后来有没有改过。
  const content = { name: Array.from(role.name.trim()).slice(0, 80).join(""), type: isTraveller ? "traveller" : role.type, ability: String(role.ability || "") };
  const real = getTrueAlignment(player, resolve);
  if (isTraveller || isTravellerPlayer(player)) {
    return { content, real, note: "旅行者的阵营由你决定。" + (real ? `魔典里记的是${ALIGNMENTS[real]}。` : "魔典里还没有记。"), choices: [
      { value: "good", label: "告诉他是善良", alignment: "good" },
      { value: "evil", label: "告诉他是邪恶", alignment: "evil" },
      { value: "none", label: "只发角色，不说阵营" }] };
  }
  const alignment = roleAlignment(role);
  // 真实阵营不同只是「是X」标记带来的（绮月、提线木偶、疯子 …）：和别的座位一样直接发，也不提阵营。单独问说书人，
  // 他一不选，全桌就只有被瞒着的人没收到。
  if (!real || real === alignment || real === getRoleBasedAlignment(player, resolve)) return { content, alignment };
  // 说书人另外改过的阵营。
  return { content, alignment, real,
    note: `魔典里他的阵营是${ALIGNMENTS[real]}，和要发的角色不一样。不想让他知道，就选「按角色」。`,
    choices: [
      { value: "role", label: "按角色：" + ALIGNMENTS[alignment], alignment },
      { value: "real", label: "告诉他真实阵营：" + ALIGNMENTS[real], alignment: real }] };
}

/** 说书人要不要告诉他，看的是这个阵营。只是「是X」标记带来的不同不算。 */
export const standing = ({ real, alignment }) => real || alignment || "";

/** 同一份东西，手机刚收到或刚看过：before、now 是 { got, seen }，没发过的没有。 */
export const isNewer = (before, now) => Boolean(before && now && ((!before.got && now.got) || (!before.seen && now.seen)));

/**
 * 名单上写的发送情况：{ text, kind, resend }。旁边的人可能看到，所以阵营改过的和别的座位说法一样。
 *
 * letter.sent 是服务器记着的 { name, alignment, got, seen }，没发过是空的。letter.known 是说书人发的时候他的真实阵营：
 * 那时选了「按角色」就算处理完，之后又变了才提醒重发。它只记在页面里，刷新后以第一次看到的为准。
 */
export function letterState(letter, reading) {
  const { sent } = letter || {};
  if (!sent) return { text: "身份还没发", kind: "none" };
  const { content, choices, alignment } = reading;
  const sentAlignment = sent.alignment || undefined;
  const isSame = content?.name === sent.name && (choices || [{ alignment }]).some((choice) => choice.alignment === sentAlignment);
  const now = standing(reading);
  if (isSame && (letter.known === undefined || now === sentAlignment)) letter.known = now;
  // 没告诉他阵营的（旅行者），阵营怎么改都不用再发。
  if (!isSame || (sentAlignment && now && now !== sentAlignment && now !== letter.known)) {
    return { text: "身份改过，还没重发", kind: "changed", resend: true };
  }
  const text = sent.seen ? "身份已看" : sent.got ? "身份已发，还没看" : "身份已发，手机还没收到";
  const kind = sent.seen ? "seen" : "sent";
  return { text: text + (sentAlignment ? "" : "（没说阵营）"), kind };
}

/**
 * 核对时要列出来的：能发的 items（要说书人先处理的排在前面）、发不了的 blocked、没有认领的 unclaimed、已经发过又没改动的 done。
 * only：只看这一次认领的座位，发过也可以再发。
 */
export function planLetters(seats, letters, game, only = "") {
  const plan = { items: [], blocked: [], unclaimed: [], done: [] };
  for (const seat of seats) {
    if (only && seat.claim !== only) continue;
    if (!seat.claim) {
      plan.unclaimed.push(seat);
      continue;
    }
    const player = game.players.find((item) => item.id === seat.player);
    const reading = player ? readRole(player, game) : { problem: "这名玩家已经不在对局里了。" };
    const letter = letters.get(seat.claim);
    const { sent, sure } = letter || {};
    if (reading.problem) plan.blocked.push({ seat, ...reading });
    else if (!only && sent && !letterState(letter, reading).resend) plan.done.push({ ...seat, state: letterState(letter, reading).text });
    else plan.items.push({ seat, ...reading, isUnsure: sure !== true, again: Boolean(sent),
      // 选好了才发：对得上人、阵营也没有疑问的，先替说书人选上。
      chosen: reading.choices || sure !== true ? "" : "yes" });
  }
  plan.items.sort((one, other) => Boolean(one.chosen) - Boolean(other.chosen));
  return plan;
}

/**
 * 已经认领、这次却不会发（没有发）的座位：[{ seat, why }]，按几号排。why 要写在面板上，那里还有给玩家扫的二维码：
 * 不能看出他是酒鬼一类的角色，或者阵营改过。具体原因只写在核对框里。
 */
export function leftOut({ items, blocked }) {
  return [...blocked.map(({ seat }) => ({ seat, why: "魔典里要先处理" })), ...items.filter((item) => !item.chosen).map(({ seat, isUnsure }) =>
    ({ seat, why: isUnsure ? "要先当面核对他的手机" : "还没选" }))]
    .sort((one, other) => one.seat.seat - other.seat.seat);
}

/** 几号、为什么没发，同样的原因写在一起。 */
export function whyLeftOut(left) {
  const reasons = new Map();
  for (const { seat, why } of left) reasons.set(why, [...(reasons.get(why) || []), seatName(seat)]);
  return [...reasons].map(([why, seats]) => `${seats.join("、")}（${why}）`).join("；");
}

const describe = ({ name, type }, alignment) =>
  `<strong>${html(name)}</strong> ${html([typeLabels[type], ALIGNMENTS[alignment]].filter(Boolean).join(" · "))}`;

function renderItem(item, index) {
  const { seat, content, choices, isUnsure } = item;
  const who = `<b>${html(seatName(seat))}</b> <span class="room-send-by">${claimedBy(seat)}${item.again ? " · 重发" : ""}</span>`;
  const unsure = isUnsure ? `<p class="room-send-warn">认领的时候对不上是哪位玩家。请先当面看他的手机，几号和名字都对，再选上。</p>` : "";
  if (!choices) {
    return `<li><label class="room-send-row"><input type="checkbox" data-letter-item="${index}"${item.chosen ? " checked" : ""}>
      <span>${who}<br>${describe(content, item.alignment)}</span></label>${unsure}</li>`;
  }
  return `<li><div class="room-send-row"><span>${who}<br>${describe(content)}</span></div>${unsure}
    <p class="room-send-warn">${html(item.note)}</p>
    <select data-letter-item="${index}" aria-label="${html(seatName(seat))} 的阵营"><option value="">先不发</option>
      ${choices.map(({ value, label }) => `<option value="${value}">${html(label)}</option>`).join("")}</select></li>`;
}

const names = (seats) => html(seats.map(seatName).join("、"));

function renderPlan({ items, blocked, unclaimed, done }) {
  const rows = items.map((item, index) => ({ row: renderItem(item, index), isReady: Boolean(item.chosen) }));
  const first = [...blocked.map(({ seat, problem }) => `<li><b>${html(seatName(seat))}</b><p class="room-send-warn">${html(problem)}</p></li>`),
    ...rows.filter(({ isReady }) => !isReady).map(({ row }) => row)];
  const ready = rows.filter(({ isReady }) => isReady).map(({ row }) => row);
  return `<h2 tabindex="-1" autofocus>核对要发的身份</h2>
    <p>别让玩家看到这一页。逐个核对几号、名字和身份，确认后才会发到手机上。看过的收不回记忆。</p>
    ${first.length ? `<h3>先看这些：不处理就不会发</h3><ul>${first.join("")}</ul>` : ""}
    ${ready.length ? `${first.length ? "<h3>会发给这些座位</h3>" : ""}<ul>${ready.join("")}</ul>` : ""}
    ${first.length || ready.length ? "" : "<p><b>没有要发的座位。</b></p>"}
    ${unclaimed.length ? `<h3>还没认领，请当面给他们看</h3><p>${names(unclaimed)}</p>` : ""}
    ${done.length ? `<h3>已经发过，没有改动</h3><ul>${done.map((seat) => `<li class="room-send-done"><b>${html(seatName(seat))}</b> <span data-letter-state="${html(seat.claim)}">${seat.state}</span></li>`).join("")}</ul>` : ""}
    <p role="status" data-letters-result></p>
    <div class="room-panel-end"><p id="room-send-left" data-letters-left></p>
      <button type="button" class="is-main" data-letters-send aria-describedby="room-send-left"></button>
      <button type="button" data-letters-cancel>取消</button></div>`;
}

/** 核对框开着时，谁收到了、谁看过了照样跟着变。seats 和 states 一一对应，states 的一项是 letterState 的回答。 */
export function paintStates(seats, states) {
  if (!states.length) return;
  for (const node of document.querySelectorAll(".room-send [data-letter-state]")) {
    const state = states[seats.findIndex((seat) => seat.claim === node.dataset.letterState)];
    if (state && node.textContent !== state.text) node.textContent = state.text;
  }
}

/** 选好了的座位要发的内容。看到的就是要发的：打开之后魔典再改，也不会悄悄换成别的。 */
export function chosenLetters(items) {
  return items.flatMap(({ seat, content, alignment, choices, chosen }) => {
    if (!chosen) return [];
    const told = choices ? choices.find((choice) => choice.value === chosen).alignment : alignment;
    return [{ claim: seat.claim, player: seat.player, content: { ...content, ...(told ? { alignment: told } : {}) } }];
  });
}

/**
 * 弹出核对框，返回关掉它的函数。send(要发的) 返回空就关掉，返回文字就留着并显示出来；关掉时叫一次 closed。
 * 正在发的时候它也可能被关掉，这时要让说书人看到的话交给 tell。
 */
export function openLetters(plan, { send, tell, closed }) {
  const box = document.createElement("dialog");
  box.className = "notes-room room-send";
  box.innerHTML = renderPlan(plan);
  document.body.append(box);
  const button = box.querySelector("[data-letters-send]");
  const result = box.querySelector("[data-letters-result]");
  let sending = false, isOpen = true;
  // 关掉就整个拿走：身份不留在页面里。
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    box.close();
    box.innerHTML = "";
    box.remove();
    markNewScreen();
    if (sending) tell("正在发身份…");
    closed();
  };
  // 浏览器自己也会关：连按两次 Esc（安卓是返回），第二次不理会 oncancel 里的 preventDefault。
  box.onclose = close;
  const left = box.querySelector("[data-letters-left]");
  const paint = () => {
    const out = leftOut(plan).length;
    left.textContent = out ? `还有 ${out} 个已认领的座位不会发。` : "";
    const count = chosenLetters(plan.items).length;
    button.textContent = sending ? "正在发…" : count ? `确认，发给 ${count} 个座位` : "还没有选要发的座位";
    button.disabled = sending || !count;
  };
  box.onchange = ({ target }) => {
    const item = plan.items[target.dataset.letterItem];
    if (!item) return;
    item.chosen = item.choices ? target.value : target.checked ? "yes" : "";
    paint();
  };
  button.onclick = async () => {
    const items = chosenLetters(plan.items);
    if (sending || !items.length) return;
    sending = true;
    result.textContent = "";
    paint();
    const problem = await send(items);
    sending = false;
    if (!isOpen) return problem && tell(problem);
    if (!problem) return close();
    result.textContent = problem;
    paint();
  };
  // 正在发的时候不能关：关了就看不到发没发成。
  const cancel = box.querySelector("[data-letters-cancel]");
  cancel.onclick = () => { if (!sending) close(); };
  box.oncancel = (event) => {
    event.preventDefault();
    cancel.onclick();
  };
  paint();
  box.showModal();
  markNewScreen(); // 「给大家发身份」和这里的确认可能在同一处：连点两下不能没看就发
  return close;
}
