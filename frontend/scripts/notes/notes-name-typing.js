// 改名字的输入框（自称、真实身份、声明历史里的「纠正角色」）：打字途中写不写进对局，什么时候算名字定下来了。
//
// 用拼音打「小恶魔」会途经 x、xi、xiao …，每敲一下输入框都报告一次，而有的角色英文名就是一两个字母（x 是 X先生）。一路写进
// 对局，原来的技能记录就会清空，或者算到途经的那个角色名下。所以座位上已经有名字或记录时，打字途中对局里什么都不动，
// 名字定下来才写一次；空着的座位没有可丢的，照旧边打边存。
//
// 离开输入框、按回车、从候选列表选中、点了别的按钮，名字就定下来了。几种情况另算：
//   - 拼音还没上屏就点了别处：浏览器把字母原样留在框里，不是用户要的。只去掉这几个字母，什么都不剩就当作没改；
//   - 切到别的窗口、切到后台、点浏览器的刷新：输入框还在用，等回来接着打。手机可能就此关掉页面，所以打成了一个角色的名字
//     照样写，自由文字和字母前面已经上屏的字也先写着（"going"）；清空了的、原来名字的前几个字不写，多半是正在重打；
//   - 页面真的要关掉或刷新：能存的都存，同样去掉字母；清空了的、去掉字母以后只剩原来名字的前几个字的不存；
//   - 不是用户点出来的重画（转屏、拖窗口换了布局）会把输入框换掉：同样能存的先存，再画。
// 输入法和浏览器不一定报告组字，所以组字只用来认出第一种，不靠它判断途中。

// 输入框 → 从第一次输入到名字定下来：
//   isHeld            途中不写进对局；
//   leftover, unsent  切走窗口时框里的字，和其中没上屏的字母：浏览器把它们留在框里，之后不再报告组字；
//   kept              切走窗口时去掉字母剩下的；
//   isWritten         切走时先写进去过，页面还没重画。
const typing = new WeakMap();
// 输入框 → 已经处理过的文字。浏览器可能为同一段文字再报告一次，那时对局可能已经撤销回去了。
const handled = new WeakMap();
// 就要随重画移走的输入框：有的浏览器在移走时补报一次 change，有的不报，一律不理。
const retired = new WeakSet();
// 正在组的字：{ target, text }。
let composition = null;

// 一个音节或它的开头（x、xi、xiao），或者两个声母的简拼（gz）。英文名 imp、spy 不是。
const SYLLABLE = /^(?:(?:[zcs]h|[bpmfdtnlgkhjqxrzcsyw])(?:a(?:i|o|ng?)?|o(?:u|ng?)?|e(?:i|r|ng?)?|i(?:a(?:o|ng?)?|e|u|ng?|o(?:ng?)?)?|u(?:a(?:i|ng?)?|o|e|i|n)?|[vü]e?)?|a(?:i|o|ng?)?|ou?|e(?:i|r|ng?)?|[bpmfdtnlgkhjqxrzcsyw]{2})$/;
// iPhone 的拼音键盘在音节之间放 U+2006，没有人会自己打出它来。相近的空格不算：微信的 @名字 后面跟着 U+2005。
const IOS_LETTERS = /[a-zü'’]*\u2006[a-zü'’\u2006]*/i;

// 拼音前面已经选好的字（小e'mo）。
const CHOSEN = /^\p{Script=Han}+/u;

/** 像不像还没上屏的拼音。音节之间是撇号或空格；前面几个字可能已经选好了。 */
function isPinyin(text) {
  const letters = text.normalize("NFC").replace(CHOSEN, "");
  return /[a-zü]/.test(letters) && letters.split(/[\s'’]+/).filter(Boolean).every((part) => SYLLABLE.test(part));
}

/** 框里还没上屏的那几个字母；没有就是空的。 */
function findUnsent(target, text, session) {
  const letters = composition?.target === target ? composition.text : "";
  if (isPinyin(letters) && text.includes(letters)) return letters;
  return text.match(IOS_LETTERS)?.[0] || (session.leftover === text && session.unsent) || "";
}

/** 是不是上面说的三种输入框。 */
export function isNameInput(target) {
  const { playerId, field, claimField } = target?.dataset || {};
  return claimField === "role" || (Boolean(playerId) && (field === "claim" || field === "trueRole"));
}

/** compositionstart / compositionupdate / compositionend。 */
export function noteComposition({ type, target, data }) {
  const current = { target, text: type === "compositionstart" ? "" : String(data || "") };
  composition = current;
  if (type !== "compositionend") return;
  // 离开输入框时，浏览器先结束组字，紧接着报告 change：等这一轮过去才算没有在组字。
  setTimeout(() => {
    if (composition === current) composition = null;
    // 先报告 change 的浏览器，组字还没结束时换回去的名字可能没生效：再放一次。
    if (handled.has(target)) target.value = handled.get(target);
  }, 0);
}

/** 又打了一个字。返回要不要先放着；hasOwner：座位上已经有名字或记录。只看这一次开始打字的时候。 */
export function holdTyping(target, hasOwner) {
  handled.delete(target);
  retired.delete(target);
  if (!typing.has(target)) typing.set(target, { isHeld: Boolean(hasOwner) });
  return typing.get(target).isHeld;
}

/** 这个输入框里有没有还没处理的字。 */
export function isTyping(target) {
  return typing.has(target);
}

/** 页面马上重画，这个输入框要移走了：之后它再报告什么都不理。 */
export function retireInput(target) {
  retired.add(target);
}

/**
 * 输入框报告打完了，或者不等它报告：when 是 "hidden"（页面切到后台）、"closing"（页面要关掉或刷新）、"redraw"（输入框
 * 就要移走）。返回：
 *   "waiting"    输入框还在用，什么都不要动；
 *   "going"      输入框还在用，先把 getTypedName 写进对局，回来接着打的还是这一次；
 *   "dropped"    没上屏的拼音，当作没改，框里已经换回 name（对局里现在的名字）；
 *   "unchanged"  和 name 一样；
 *   "settled"    名字定下来了，把 getTypedName 写进对局，再重画页面；
 *   "handled"    这段文字已经处理过了，页面可能还没重画。
 * 前四种不用重画：桌面上离开输入框是因为按下了别的按钮，这时重画会换掉那个按钮，点击就落空了。
 * isRole(text)：是不是一个角色的名字。
 */
export function endTyping(target, name, isRole, when = "") {
  if (retired.has(target)) return "waiting";
  if (handled.has(target) && handled.get(target) === target.value) return "handled";
  const session = typing.get(target) || { isHeld: true };
  const text = target.value;
  const isAway = when === "hidden" || (!when && document.hasFocus?.() === false && document.activeElement === target);
  const isInterrupted = isAway || Boolean(when);
  const unsent = findUnsent(target, text, session);
  // 没有报告组字的 x，也许是「X先生」的英文名，也许后面还没打。用户自己离开时算数，不是他离开的就当作没上屏。
  const letters = unsent || (isInterrupted && isPinyin(text) ? text.replace(CHOSEN, "") : "");
  const at = text.lastIndexOf(letters);
  let kept = letters ? (text.slice(0, at) + text.slice(at + letters.length)).trim() : text;
  // 原来名字的前几个字：多半是正在重打它。
  if ((letters ? isInterrupted : isAway && !isRole(text)) && name.startsWith(kept)) kept = "";
  const isBlank = isInterrupted && !kept.trim();

  if (isAway ? letters || isBlank || !isRole(text) : when === "closing" && isBlank) {
    typing.set(target, Object.assign(session, { leftover: text, unsent, kept }));
    if (isBlank) return "waiting";
    session.isWritten = true;
    return "going";
  }

  typing.delete(target);
  const isCut = session.isHeld && (Boolean(letters) || isBlank);
  const value = isCut ? kept.trim() || name : text;
  if (isCut) target.value = value;
  handled.set(target, value);
  if (!session.isHeld || session.isWritten || value.trim() !== name.trim()) return "settled";
  return isCut ? "dropped" : "unchanged";
}

/** 要写进对局的名字。不从框里读：里面可能还有字母，有的浏览器在组字结束之前也不让改框里的字。 */
export function getTypedName(target) {
  return typing.has(target) ? typing.get(target).kept : handled.get(target);
}
