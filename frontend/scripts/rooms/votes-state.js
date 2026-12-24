// 白天的「提名、投票与处决」里手机提名和举手的位置。内容由 host-votes.js 画，笔记页不直接引用它；情况变了只换这几块，不重画
// 整页，说书人可能正在打字。没有房间在同步、数据库里没有这个功能时都是空的。每个笔记页都会加载这个文件，保持小。
import { escapeHtml } from "../utils.js";

let tool = null; // { gameId, draw(slot, nominationId), act(action, data), isVoting(nominationId) }
let shown = "";  // 画着的是哪一局
const drawn = new Map(); // 画着的内容：data-room-votes 的值 → html

const isShown = (gameId) => Boolean(tool) && tool.gameId === gameId;
const drawSlot = (key) => (isShown(shown) ? tool.draw(...key.split(":")) : "");

/** 换上（only 不填）或者只在现在用的就是 only 时撤下。 */
export function setVoteTool(next, only) {
  if (only && tool !== only) return;
  tool = next;
  refreshVotes();
}

/** slot：panel（提名列表下面那一块）、row:提名编号（一条提名里）、note（入夜按钮上面那一行）。 */
export function renderVotes(game, slot) {
  shown = game.id;
  const html = drawSlot(slot);
  drawn.set(slot, html);
  return `<div class="room-votes" data-room-votes="${escapeHtml(slot)}">${html}</div>`;
}

/** 这条提名正在用手机举手：手动记票的格子先收起来，免得记完又被盖掉。 */
export const isVoting = (game, nominationId) => isShown(game.id) && tool.isVoting(nominationId);

export function refreshVotes() {
  document.querySelectorAll?.("[data-room-votes]").forEach((node) => {
    const slot = node.dataset.roomVotes;
    const [kind, nominationId] = slot.split(":");
    if (kind === "row") node.closest?.(".notes-nomination-votes")?.classList.toggle("is-voting", isShown(shown) && tool.isVoting(nominationId));
    const html = drawSlot(slot);
    if (html === drawn.get(slot)) return;
    drawn.set(slot, html);
    const held = node.contains?.(document.activeElement) && document.activeElement.dataset.focusKey;
    node.innerHTML = html;
    if (held) [...node.querySelectorAll("[data-focus-key]")].find((item) => item.dataset.focusKey === held)?.focus({ preventScroll: true });
  });
}

/** 这几块里的按钮，data-notes-action 都以 votes- 开头。 */
export function useVotes(game, action, data) {
  if (isShown(game.id)) tool.act(action.slice("votes-".length), data);
}
