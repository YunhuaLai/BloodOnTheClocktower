import { getNotesSpaceId } from "../notes-state.js";

// 赛后结算里填了、还没保存的内容。浏览器不保证能拦住关闭（Chrome 连按两次 Esc，第二次一定关掉；手机返回键也可能这样），
// 所以边填边留在内存里，下次打开放回去：{ [玩家 id/栏目]: 内容 }，只有改过的格子。
// 只在这个页面打开期间有效；按账号分开，换了账号看不到。
const drafts = new Map();

/** 这局的未保存内容。键在打开窗口时就定下：窗口开着时换了账号，也不会记到别的账号名下。 */
export function getSettlementDraft(game) {
  const key = JSON.stringify([getNotesSpaceId(), game.id]);
  return {
    read: () => drafts.get(key),
    keep: (changes) => { drafts.set(key, changes); },
    drop: () => { drafts.delete(key); },
  };
}

/** 「赛后结算」按钮上的字：关掉窗口后，靠它看出还有没保存的内容。 */
export function getSettlementLabel(game) {
  return getSettlementDraft(game).read() ? "赛后结算（未保存）" : "赛后结算";
}
