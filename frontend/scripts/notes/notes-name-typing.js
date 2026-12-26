// 改名字的输入框（自称、真实身份、声明历史里的「纠正角色」）：打字途中写不写进对局，什么时候算名字定下来了。
//
// 用拼音打「小恶魔」会途经 x、xi、xiao …，每敲一下输入框都报告一次，而有的角色英文名就是一两个字母（x 是 X先生）。一路写进
// 对局，原来的技能记录就会清空，或者算到途经的那个角色名下。所以座位上已经有名字或记录时，打字途中对局里什么都不动，
// 名字定下来才写一次；空着的座位没有可丢的，照旧边打边存。
//
// 离开输入框、按回车、从候选列表选中、点了别的按钮，名字就定下来了。两种情况不算：
//   - 拼音还没上屏就点了别处：浏览器把字母原样留在框里，不是用户要的名字。当作没改；
//   - 切到别的窗口、切到后台、点浏览器的刷新：输入框还在用，等回来接着打。已经打成一个角色的名字（不是只有字母）的照样写，
//     手机可能就此关掉页面。
// 输入法和浏览器不一定报告组字，所以组字只用来认出第一种，不靠它判断途中。

// 输入框 → { isHeld, leftover }，从第一次输入到名字定下来。leftover 是切走窗口时没上屏、被浏览器留在框里的拼音。
const typing = new WeakMap();
// 输入框 → 已经处理过的文字。输入框随重画移走时，浏览器会为同一段文字再报告一次，那时对局可能已经撤销回去了。
const handled = new WeakMap();
// 正在组的字：{ target, text }。
let composition = null;

const LETTERS = /^[\x20-\x7e]*$/;
// 一个音节或它的开头（x、xi、xiao），或者两个声母的简拼（gz）。英文名 imp、spy 不是。
const SYLLABLE = /^(?:(?:[zcs]h|[bpmfdtnlgkhjqxrzcsyw])(?:a(?:i|o|ng?)?|o(?:u|ng?)?|e(?:i|r|ng?)?|i(?:a(?:o|ng?)?|e|u|ng?|o(?:ng?)?)?|u(?:a(?:i|ng?)?|o|e|i|n)?|ve?)?|a(?:i|o|ng?)?|ou?|e(?:i|r|ng?)?|[bpmfdtnlgkhjqxrzcsyw]{2})$/;
const isPinyin = (text) => text.split(/[' ]+/).filter(Boolean).every((part) => SYLLABLE.test(part)) && /[a-z]/.test(text);

/** 是不是上面说的三种输入框。 */
export function isNameInput(target) {
  const { playerId, field, claimField } = target?.dataset || {};
  return claimField === "role" || (Boolean(playerId) && (field === "claim" || field === "trueRole"));
}

/** compositionstart / compositionupdate / compositionend。 */
export function noteComposition({ type, target, data }) {
  const current = { target, text: type === "compositionstart" ? "" : String(data || "") };
  composition = current;
  // 离开输入框时，浏览器先结束组字，紧接着报告 change：等这一轮过去才算没有在组字。
  if (type === "compositionend") setTimeout(() => { if (composition === current) composition = null; }, 0);
}

/** 又打了一个字。返回要不要先放着；hasOwner：座位上已经有名字或记录。只看这一次开始打字的时候。 */
export function holdTyping(target, hasOwner) {
  handled.delete(target);
  if (!typing.has(target)) typing.set(target, { isHeld: Boolean(hasOwner), leftover: "" });
  return typing.get(target).isHeld;
}

/** 这个输入框里有没有还没处理的字。 */
export function isTyping(target) {
  if (typing.get(target)?.isHeld && target.value === target.defaultValue) typing.delete(target);
  return typing.has(target);
}

/**
 * 输入框报告打完了，或者页面要离开（isLeaving）：
 *   "waiting"    输入框还在用，什么都不要动；
 *   "dropped"    没上屏的拼音，当作没改，框里已经换回 name（原来的名字）；
 *   "unchanged"  还是原来的名字；
 *   "settled"    名字定下来了，写进对局，再重画页面；
 *   "handled"    这段文字已经处理过了，页面可能还没重画。
 * 前三种不用重画：桌面上离开输入框是因为按下了别的按钮，这时重画会换掉那个按钮，点击就落空了。
 * isRole(text)：是不是一个角色的名字。
 */
export function endTyping(target, name, isRole, isLeaving = false) {
  if (handled.has(target) && handled.get(target) === target.value) return "handled";
  const session = typing.get(target) || { isHeld: true, leftover: "" };
  const isAway = isLeaving || (document.hasFocus?.() === false && document.activeElement === target);
  const isComposing = composition?.target === target && isPinyin(composition.text);

  if (isAway && (isComposing || LETTERS.test(target.value) || !isRole(target.value))) {
    if (isComposing) session.leftover = target.value;
    typing.set(target, session);
    return "waiting";
  }

  typing.delete(target);
  const isLeftover = Boolean(session.leftover) && session.leftover === target.value;
  let verdict = "settled";
  if (session.isHeld && target.value.trim() === name.trim()) verdict = "unchanged";
  else if (session.isHeld && (isComposing || isLeftover)) {
    target.value = name;
    verdict = "dropped";
  }
  handled.set(target, target.value);
  return verdict;
}
