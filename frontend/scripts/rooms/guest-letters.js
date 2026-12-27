// 说书人发到这台手机上的身份和夜间信息：按住才显示，松开、切到后台、锁屏、失去焦点就遮住。
//
// 内容只在这个文件的变量里，不写进本机存储、网址和日志；遮住时也不留在页面里（文字、标题、给读屏软件的说明都没有）。
// 切到后台连变量也丢掉，回来时重新取：离开的时候说书人可能已经撤回了。
//
// 两块在每台坐下的手机上都一样，一直都在：有没有内容、收到、看过、改发、撤回，样子、文字和能不能按都不变，也不念出来。
// 谁收到过、谁还没有，旁边的人看不出来。这些只写在打开的卡片里。
//
// 按住的人正看着，内容到了就地换；点开以后手机可能已经放在桌上，没显示过的不会自己出现，要他再点一次。
import { icon } from "../icons.js";
import { escapeHtml as html } from "../utils.js";

const TYPES = { townsfolk: "镇民", outsider: "外来者", minion: "爪牙", demon: "恶魔", traveller: "旅行者" };
const ALIGNMENTS = { good: "善良", evil: "邪恶" };
const TAP_MS = 30000; // 点一下显示的，这么久没有再滑动就自己遮住
const CARD_GAP = 8; // 卡片和按钮、和屏幕边上隔这么远（见 board.css）
const COVERED = '<p class="room-letter-covered">已遮住</p>';

const block = (name, label, hold, sub, hint = "") => `<section class="room-letter" data-${name} hidden>
    <button type="button" class="room-letter-hold" data-${name}-hold><strong>${hold}</strong><span>${sub}</span></button>
    <button type="button" class="room-letter-tap" data-${name}-tap>点一下显示</button>
    ${icon("eye-off")}
    <div class="room-letter-card" data-${name}-card tabindex="-1" role="group" aria-label="${label}" hidden>${COVERED}</div>
    ${hint}
  </section>`;

export const LETTER = block("letter", "身份", "按住查看身份", "看的时候别让旁边的人看到");
export const TELLS = block("tells", "夜间信息", "按住查看夜间信息", "松手就遮住",
  "<p>说书人发来的夜间信息，每台手机上都有这一块。不会提醒，要自己打开看。一屏放不下时，用「点一下显示」，可以上下滑。</p>");

// 阵营和类型都不用颜色区分：远处瞥见颜色就等于看见了身份。
function renderRole({ name, type, alignment, ability }) {
  const kind = [TYPES[type], ALIGNMENTS[alignment]].filter(Boolean).join(" · ");
  return `<p class="room-letter-name">${html(name)}</p>
    <p><b>${html(kind)}</b>${alignment ? "" : `${kind ? "，" : ""}阵营请问说书人`}</p>
    <p>${html(ability || "没有能力说明，请问说书人。")}</p>`;
}

const renderTell = ({ day, number, text }) => `<li><b>第 ${Number(number)} ${day ? "天" : "夜"}</b><p>${html(text)}</p></li>`;
const renderTells = (tells) => (tells.length ? `<ol>${tells.map(({ content }) => renderTell(content)).reverse().join("")}</ol>` : "<p>说书人还没有发过内容。</p>");

/** 按住（或点一下）才显示的一块。render：现在要显示的内容。onOpen：显示了最新的。 */
function createCover(find, name, { render, onOpen }) {
  const [section, card, hold, tap] = ["", "-card", "-hold", "-tap"].map((part) => find(name + part));
  let shown = "";        // 正在显示的是怎么打开的："hold" 或 "tap"
  let timer;

  function open(by) {
    clearTimeout(timer);
    const isNew = !shown;
    shown = by;
    const isLatest = isNew || by === "hold"; // 点开以后又按住：人在看了，换成最新的
    if (isLatest) card.innerHTML = render();
    if (isNew) {
      card.hidden = false;
      place();
    }
    tap.textContent = "遮住";
    if (by === "tap") {
      coverLater();
      card.focus({ preventScroll: true }); // 读屏软件接着念内容
    }
    if (isLatest) onOpen();
  }

  /**
   * 卡片盖在按钮上面的圆桌上，不挤动页面；页面往下滑过、上面不够高时放在下面。横着拿的手机上下都不够高：放在上面，页面滑出缺的
   * 那一点，整张看得到。只看按钮在哪里、屏幕多高，和内容无关。
   */
  function place() {
    const { top, bottom } = hold.getBoundingClientRect();
    const space = card.offsetHeight + CARD_GAP * 2;
    card.classList.toggle("is-below", top < space && window.innerHeight - bottom >= space);
    const shape = card.getBoundingClientRect();
    if (shape.top < 0 || shape.bottom > window.innerHeight) card.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  function coverLater() {
    clearTimeout(timer);
    timer = setTimeout(cover, TAP_MS);
  }
  card.onscroll = () => { if (shown === "tap") coverLater(); }; // 很长的还没看完

  function cover() {
    if (!shown) return;
    clearTimeout(timer);
    const isFocused = document.activeElement === card;
    shown = "";
    card.innerHTML = COVERED;
    card.classList.toggle("is-below", false); // 和没打开过的一模一样
    card.hidden = true;
    tap.textContent = "点一下显示";
    if (isFocused) tap.focus();
  }
  const release = () => { if (shown === "hold") cover(); };

  hold.onpointerdown = (event) => {
    if (event.button > 0) return;
    // 手指滑出按钮也算按着，松开时一定收得到。
    try { hold.setPointerCapture(event.pointerId); } catch { /* 手指已经离开 */ }
    open("hold");
  };
  hold.onpointerup = hold.onpointercancel = hold.onlostpointercapture = hold.onblur = release;
  hold.onkeydown = (event) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (!event.repeat) open("hold");
  };
  hold.onkeyup = release;
  // 长按不选中文字、不弹菜单；样式里另有 user-select 和 -webkit-touch-callout。
  hold.ontouchstart = section.oncontextmenu = (event) => event.preventDefault();
  tap.onclick = () => (shown ? cover() : open("tap"));

  return {
    section, cover,
    /** 正在显示的是怎么打开的："hold" 或 "tap"，遮住时是空的。 */
    shownBy: () => shown,
    /** 正看着的时候内容变了：就地换掉。 */
    redraw(content = render()) { if (shown) card.innerHTML = content; },
  };
}

/** find：按 data-… 取页面上的一块。onSeen：第一次真正看到时叫一声，好马上告诉说书人。 */
export function createLetters(find, onSeen) {
  let claim = "";
  let role = null;       // { id, again, seen, content }；content 空着就是要重新取
  let recalled = false;
  let hasRole = false;   // 数据库里有没有发身份这个功能
  let isRoleFresh = false; // 手上的身份（或者「还没有」）是不是现在的；切到后台之后要重新取
  let tells = [];        // 夜间信息，按发来的先后：{ id, seen, content }
  let isFresh = false;   // 手上的夜间信息是不是全的；切到后台之后要重新取
  let hasTells = false;  // 数据库里有没有夜间信息这个功能
  let roleOnCard = "";   // 打开的卡片上写着哪一条身份，没有时是空的
  let tellsOnCard = [];  // 打开的卡片上写着哪几条夜间信息
  let drops = 0;         // 忘掉过几次内容
  const unsaved = new Set(); // 已经看过、服务器还没记下的
  let isNew = false;         // 刚到手，服务器还不知道收到了

  const roleCover = createCover(find, "letter", {
    render() {
      roleOnCard = (isRoleFresh && role?.id) || "";
      if (!isRoleFresh) return "<p>正在重新连接，连上后可以看身份。</p>";
      if (recalled) return "<p>说书人撤回了发给你的身份，请以他当面说的为准。</p>";
      if (!role) return "<p>说书人还没有发过内容。</p>";
      return (role.again && !role.seen ? "<p>身份有更新，请再看一次。</p>" : "") + renderRole(role.content);
    },
    onOpen: seeRole,
  });
  const tellCover = createCover(find, "tells", {
    render() {
      tellsOnCard = isFresh ? tells.map(({ id }) => id) : [];
      return isFresh ? renderTells(tells) : "<p>正在重新连接，连上后再看。</p>";
    },
    onOpen: seeTells,
  });

  function seeRole() {
    if (!isRoleFresh || !role || role.seen) return;
    role.seen = true;
    unsaved.add(role.id);
    onSeen();
  }

  function seeTells() {
    const fresh = tells.filter(({ id, seen }) => !seen && tellsOnCard.includes(id)); // 没显示过的不算
    for (const letter of fresh) {
      letter.seen = true;
      unsaved.add(letter.id);
    }
    if (fresh.length) onSeen();
  }

  // 不看有没有内容：先出现的那一台就是收到过的。
  function paint() {
    roleCover.section.hidden = !claim || !hasRole;
    tellCover.section.hidden = !claim || !hasTells;
  }

  function cover() {
    roleCover.cover();
    tellCover.cover();
  }
  window.addEventListener("blur", cover);
  window.addEventListener("pagehide", drop);

  /** 遮住，并忘掉内容。 */
  function drop() {
    drops += 1;
    cover();
    if (role) role.content = null;
    tells.forEach((letter) => { letter.content = null; });
    isRoleFresh = isFresh = false;
  }

  function takeRole(next, known) {
    const before = role;
    const wasFresh = isRoleFresh;
    recalled = !next && known && (recalled || Boolean(before));
    // 说书人那边还不知道这台手机收到过，就又改发了：手机自己知道换过。
    const again = next?.again || Boolean(before && (before.id !== next?.id || before.again));
    role = next ? { id: next.id, again, seen: next.seen || unsaved.has(next.id),
      // 在后台时收到的回答也不留内容，回来再取。
      content: document.hidden ? null : next.content || (before?.id === next.id ? before.content : null) } : null;
    isRoleFresh = known && !document.hidden && (!role || Boolean(role.content));
    const by = roleCover.shownBy();
    if (!by) return;
    // 点开的，刚重新连上：遮住，有没有内容都一样。
    if (by === "tap" && !wasFresh) return known && roleCover.cover();
    // 正看着的被撤回或换掉了：马上遮住。
    if (roleOnCard && role?.id !== roleOnCard) return roleCover.cover();
    if (by === "hold" && isRoleFresh && (!wasFresh || (role && !roleOnCard))) {
      roleCover.redraw();
      seeRole();
    }
  }

  function takeTells(next, known) {
    const before = new Map(tells.map((letter) => [letter.id, letter]));
    const wasFresh = isFresh;
    tells = next.map(({ id, seen, content }) => ({ id, seen: seen || unsaved.has(id),
      content: document.hidden ? null : content || before.get(id)?.content || null }));
    isFresh = known && !document.hidden && tells.every(({ content }) => content);
    const by = tellCover.shownBy();
    if (!by) return;
    if (by === "tap" && !wasFresh) return known && tellCover.cover(); // 和身份一样
    if (!isFresh) return;
    const left = tells.filter(({ id }) => tellsOnCard.includes(id));
    if (by === "hold") {
      // 多了、少了几条，或者刚重新连上：就地换，不遮也不提示。
      if (!wasFresh || left.length !== tells.length || left.length !== tellsOnCard.length) tellCover.redraw();
    } else if (left.length !== tellsOnCard.length) {
      // 点开的只去掉撤回的，新来的不写上去；写着的全换掉了就遮住。
      if (!left.length && tells.length) return tellCover.cover();
      tellsOnCard = left.map(({ id }) => id);
      tellCover.redraw(renderTells(left));
    }
    seeTells();
  }

  return {
    /** 发请求时记下，回答来了交给 take()。 */
    drops: () => drops,
    /** 随每次请求带上：手上有的（不用再带内容回来），和已经看过的。 */
    report() {
      const held = [role, ...tells].filter((letter) => letter?.content).map(({ id }) => id);
      return { ...(held.length ? { letters: held } : {}), ...(unsaved.size ? { seen: [...unsaved] } : {}) };
    },
    /** 有要告诉说书人的（收到了、看过了），或者手上还缺内容，都等着下一次请求：不能等到很久以后。 */
    owes: () => isNew || unsaved.size > 0 || [role, ...tells].some((letter) => letter && !letter.content),
    /**
     * own：现在这次认领，没有座位时是空的。letters：服务器的回答里发给它的；数据库里还没有这个功能时没有。
     * asked：发请求时的 drops()。之后忘掉过内容的，回答不算数：请求里写着「手上已有」，服务器就没有再给内容，
     * 用了的话，收到过东西的手机还在「重新连接」，没收到过的却已经「连上了」。
     */
    take(letters, own = "", asked = drops) {
      if (own !== claim) {
        cover();
        claim = own;
        role = null;
        recalled = false;
        tells = [];
        isRoleFresh = isFresh = false;
        unsaved.clear();
      }
      const known = hasRole = Boolean(letters);
      if (asked !== drops) return paint();
      const now = new Map((letters || []).map((letter) => [letter.id, letter]));
      for (const id of unsaved) if (!now.has(id) || now.get(id).seen) unsaved.delete(id); // 记下了，或者已经撤回、换掉了
      // 不认识的种类（更新的版本发来的）不显示，也不报「收到」。
      takeRole(letters?.find(({ kind }) => kind === "role"), known);
      takeTells((letters || []).filter(({ kind }) => kind === "tell"), known);
      isNew = [role, ...tells].some((letter) => letter?.content && now.get(letter.id).content);
      paint();
    },
    /** 数据库里有夜间信息这个功能：每台坐下的手机都显示那一块。 */
    offerTells(exists) {
      if (!exists || hasTells) return;
      hasTells = true;
      paint();
    },
    /**
     * 填进自己的对局用的。content：这次认领的身份，看过了才有：{ name, type, alignment, ability }。
     * isOffered：数据库里有这个功能；isFresh：手上的是现在的，不是正在重新连接。这两样每台手机都一样，不看有没有内容。
     */
    role: () => ({ content: role?.seen ? role.content : null, isOffered: hasRole, isFresh: isRoleFresh }),
    drop,
    stop() {
      drop();
      window.removeEventListener("blur", cover);
      window.removeEventListener("pagehide", drop);
    },
  };
}
