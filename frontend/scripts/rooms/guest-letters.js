// 说书人发到这台手机上的身份：按住才显示，松开、切到后台、锁屏、失去焦点就遮住。
//
// 内容只在这个文件的变量里，不写进本机存储、网址和日志；遮住时也不留在页面里（文字、标题、给读屏软件的说明都没有）。
// 切到后台连变量也丢掉，回来时重新取：离开的时候说书人可能已经撤回了。
import { escapeHtml as html } from "../utils.js";

const TYPES = { townsfolk: "镇民", outsider: "外来者", minion: "爪牙", demon: "恶魔", traveller: "旅行者" };
const ALIGNMENTS = { good: "善良", evil: "邪恶" };
const TAP_MS = 30000; // 点一下显示的，这么久后自己遮住
const COVERED = '<p class="room-letter-covered">已遮住</p>';

// 阵营和类型都不用颜色区分：远处瞥见颜色就等于看见了身份。
export const LETTER = `<section class="room-letter" data-letter hidden>
    <p role="status" data-letter-note></p>
    <div class="room-letter-card" data-letter-card tabindex="-1" role="group" aria-label="身份">${COVERED}</div>
    <button type="button" class="room-letter-hold" data-letter-hold>按住查看身份</button>
    <button type="button" data-letter-tap>点一下显示</button>
  </section>`;

function renderRole({ name, type, alignment, ability }) {
  const kind = [TYPES[type], ALIGNMENTS[alignment]].filter(Boolean).join(" · ");
  return `<p class="room-letter-name">${html(name)}</p>
    <p><b>${html(kind)}</b>${alignment ? "" : `${kind ? "，" : ""}阵营请问说书人`}</p>
    <p>${html(ability || "没有能力说明，请问说书人。")}</p>`;
}

/** find：按 data-… 取页面上的一块。onSeen：第一次真正看到时叫一声，好马上告诉说书人。 */
export function createLetters(find, onSeen) {
  const [section, note, card, hold, tap] = ["", "-note", "-card", "-hold", "-tap"].map((name) => find("letter" + name));
  let claim = "";
  let role = null;       // { id, again, seen, content }；content 空着就是要重新取
  let recalled = false;
  let shown = "";        // 正在显示的是怎么打开的："hold" 或 "tap"
  let timer;
  const unsaved = new Set(); // 已经看过、服务器还没记下的

  function paint() {
    section.hidden = !role && !recalled;
    tap.textContent = shown ? "遮住" : "点一下显示";
    if (shown) return; // 看的时候说明不变，不会突然挪动或念出来
    const text = recalled ? "说书人撤回了发给你的身份，请以他当面说的为准。"
      : !role ? "" : !role.content ? "正在重新连接，连上后可以看身份。"
      : role.seen ? "身份已经看过，可以再看。"
      : (role.again ? "身份有更新，请再看一次。" : "身份已送到。") + "看的时候别让旁边的人看到。";
    if (note.textContent !== text) note.textContent = text;
    [card, hold, tap].forEach((node) => { node.hidden = !role; });
    hold.disabled = tap.disabled = !role?.content;
  }

  function open(by) {
    if (!role?.content) return;
    clearTimeout(timer);
    const isNew = !shown;
    shown = by;
    if (isNew) card.innerHTML = renderRole(role.content);
    paint();
    if (by === "tap") {
      timer = setTimeout(cover, TAP_MS);
      card.focus(); // 读屏软件接着念内容
    }
    if (!role.seen) {
      role.seen = true;
      unsaved.add(role.id);
      onSeen();
    }
  }

  function cover() {
    if (!shown) return;
    clearTimeout(timer);
    const isFocused = document.activeElement === card;
    shown = "";
    card.innerHTML = COVERED;
    paint();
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
  window.addEventListener("blur", cover);
  window.addEventListener("pagehide", drop);

  /** 遮住，并忘掉内容。 */
  function drop() {
    cover();
    if (role) role.content = null;
    paint();
  }

  return {
    /** 随每次请求带上：手上有的（不用再带内容回来），和已经看过的。 */
    report: () => ({ ...(role?.content ? { letters: [role.id] } : {}), ...(unsaved.size ? { seen: [...unsaved] } : {}) }),
    /** own：现在这次认领，没有座位时是空的。letters：服务器的回答里发给它的；数据库里还没有这个功能时没有。 */
    take(letters, own = "") {
      if (own !== claim) {
        cover();
        claim = own;
        role = null;
        recalled = false;
        unsaved.clear();
      }
      const next = letters?.find((letter) => letter.kind === "role");
      const before = role;
      for (const id of unsaved) if (next?.seen || next?.id !== id) unsaved.delete(id); // 记下了，或者已经撤回、换掉了
      recalled = !next && Boolean(letters) && (recalled || Boolean(before));
      // 说书人那边还不知道这台手机收到过，就又改发了：手机自己知道换过。
      const again = next?.again || Boolean(before && (before.id !== next?.id || before.again));
      role = next ? { id: next.id, again, seen: next.seen || unsaved.has(next.id),
        // 在后台时收到的回答也不留内容，回来再取。
        content: document.hidden ? null : next.content || (before?.id === next.id ? before.content : null) } : null;
      // 正看着的被撤回或换掉了：马上遮住。
      if (role?.id !== before?.id) cover();
      paint();
    },
    drop,
    stop() {
      drop();
      window.removeEventListener("blur", cover);
      window.removeEventListener("pagehide", drop);
    },
  };
}
