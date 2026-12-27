// This route accepts only the public projection. It never opens the notes store.
import { reportCaught } from "../error-report.js";
import { lastRoom, forgetRoom, tidyRooms } from "../rooms/guest-store.js";
import { escapeHtml } from "../utils.js";
import { icon } from "../icons.js";

const RING = { r: 94, edge: 490 }; // 圆桌画在 1000×1000 里：座位最大的半径、最外面到圆心多远
const CROWD = 15; // 比这更多（加上旅行者）时里外错开坐，圆才够大，名字才看得清

/** 每个座位画在哪里：[{ x, y, r }]。 */
function placeSeats(count) {
  const isCrowded = count > CROWD;
  const half = Math.sin(Math.PI / Math.max(count, 3));
  const r = isCrowded ? Math.min(82, 1640 / count) : Math.min(RING.r, (RING.edge * half - 5) / (1 + half));
  // 错开坐而人数是单数时，头尾两个都在外圈，中间多留一点。
  const seam = Math.max(360 / count, isCrowded && count % 2 ? 24 : 0);
  return Array.from({ length: count }, (_, index) => {
    const angle = (index * (360 - seam) / Math.max(count - 1, 1)) * Math.PI / 180;
    const distance = isCrowded && index % 2 ? 272 : RING.edge - r;
    return { x: 500 + distance * Math.sin(angle), y: 500 - distance * Math.cos(angle), r };
  });
}

// 大约有几个汉字宽：字母和数字不到一个字，i、l 这些更窄，大写和 m、w 宽一些。
const widthOf = (text) => Array.from(text).reduce((sum, char) => {
  if (char > "\u024f") return sum + 1;
  return sum + (/[ijlrtfI.,' ]/.test(char) ? 0.36 : /[mwMW@]/.test(char) ? 0.9 : /[A-Z]/.test(char) ? 0.7 : 0.58);
}, 0);

/** 从头取，不超过这么宽。 */
function cut(text, width) {
  let kept = "";
  for (const char of text) {
    if (widthOf(kept + char) > width + 0.01) break;
    kept += char;
  }
  return kept;
}

/** 名字在圆里怎么写：一行，放不下就两行，再放不下就省略。rooms：一行时、两行时每一行最多多宽。返回 { lines, scale }，scale 是字缩小到几成。 */
function nameLines(name, [single, ...double]) {
  const text = name.trim();
  const written = (lines, rooms) => ({ lines, scale: Math.min(1, ...lines.map((line, index) => rooms[index] / widthOf(line))) });
  const inOneLine = written([text], [single]);
  if (inOneLine.scale > 0.85) return inOneLine;
  // 英文在词和词之间断开；宁可小一点，也不从一个词中间断开。
  const words = text.split(/\s+/);
  const inWords = words.slice(1).map((_, index) => written([words.slice(0, index + 1).join(" "), words.slice(index + 1).join(" ")], double));
  if (/^[\u0000-\u024f]+$/.test(text)) inWords.push(inOneLine);
  const best = inWords.sort((a, b) => b.scale - a.scale)[0];
  if (best?.scale > 0.75) return best;
  const width = widthOf(text);
  const [first, second] = double;
  const head = cut(text, width > first + second ? first : Math.min(first, Math.max(Math.ceil(width / 2), width - second)));
  const rest = text.slice(head.length);
  return { lines: [head, widthOf(rest) > second ? cut(rest, second - 0.6) + "…" : rest].map((line) => line.trim()), scale: 1 };
}

/** 圆里的字：号码、名字，下面可以有一句（已死，有票）。 */
function seatText({ seat, name, note, r }) {
  const room = (y, size) => (2 * Math.sqrt(r * r - y * y) - 12) / size; // 这一行离圆心最远的边在 y 时，放得下几个字宽
  const { lines, scale } = nameLines(name, note ? [room(24, 34), room(40, 30), room(22, 30)] : [room(42, 34), room(22, 34), room(50, 34)]);
  // [号码的位置和大小, 名字的位置, 名字的大小]
  const [top, size, rows, font] = lines.length > 1
    ? note ? [-46, 36, [-13, 17], 30] : [-30, 44, [10, 46], 34]
    : note ? [-28, 48, [9], 34] : [-6, 52, [38], 34];
  return `<text class="public-board-number" y="${top}" font-size="${size}">${seat}</text>
          ${lines.map((line, index) => `<text class="public-board-name" y="${rows[index]}" font-size="${Math.floor(font * scale)}">${escapeHtml(line)}</text>`).join("")}
          ${note ? `<text class="public-board-note" y="48" font-size="${note.length > 2 ? 28 : 30}">${note}</text>` : ""}`;
}

/** 给读屏软件的一句：谁已经死了，正在提名谁。 */
function describeBoard({ players, nomination }, ballot) {
  const dead = players.filter((player) => player.dead).map(({ seat }) => seat).join("、");
  const { from, to } = ballot || nomination || {};
  return "玩家圆桌" + [dead && dead + " 号已死", to && (from ? from + " 号提名 " : "正在提名 ") + to + " 号"].filter(Boolean).map((text, index) => (index ? "，" : "：") + text).join("");
}

/**
 * The public screen, and the same table on the phones (styles/board.css lays the two out).
 * ballot: the vote going on by phone (rooms/guest-votes.js), { from, to, state }. hands: the seats with a hand up, only
 * when the storyteller lets everybody see them; without it nothing here says how many there are. me: the seat of this
 * phone's player.
 */
export function renderBoard(board, now = Date.now(), ballot = null, hands = null, me = 0) {
  const { players, nomination, day, number, highest, threshold, end, left } = board;
  const seconds = Math.max(0, Math.ceil((end ? end - now : left) / 1000));
  const clock = end || left ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "";
  const { from, to } = ballot || nomination || {};
  const places = placeSeats(players.length);
  const aim = players.findIndex(({ seat }) => seat === (to || me));
  const fact = (name, label, value) => `<p class="is-${name}${value ? "" : " is-empty"}"><span>${label}</span> <b>${value || "—"}</b></p>`;
  const hand = () => {
    const [dx, dy] = [places[aim].x - 500, places[aim].y - 500];
    const distance = Math.hypot(dx, dy);
    const reach = (distance - places[aim].r - 18) / distance;
    return `<path class="public-board-hand" d="M500 500L${(500 + dx * reach).toFixed(1)} ${(500 + dy * reach).toFixed(1)}"/>`;
  };
  return `<section class="public-board${day ? "" : " is-night"}">
    <svg viewBox="0 0 1000 1000" role="img" aria-label="${describeBoard(board, ballot)}">
      <circle class="public-board-tick" cx="500" cy="500" r="490.5" stroke-dasharray="3.2 48.165" stroke-dashoffset="1.6"/>
      <circle class="public-board-tick is-hour" cx="500" cy="500" r="484" stroke-dasharray="6.4 247.024" stroke-dashoffset="3.2"/>
      ${aim < 0 ? "" : hand()}
      <circle class="public-board-center" cx="500" cy="500" r="150"/>
      <text class="public-board-phase" x="500" y="506">${day ? "白天" : "夜晚"} ${number}</text>
      <text class="public-board-alive" x="500" y="562">存活 ${players.filter((player) => !player.dead).length} 人</text>
      ${players.map((player, index) => {
        const { x, y, r } = places[index];
        const isUp = hands?.includes(player.seat);
        const isMe = player.seat === me;
        const kinds = [player.dead && "is-dead", player.seat === from && "is-from", player.seat === to && "is-to", isMe && "is-me", isUp && "is-up"].filter(Boolean);
        return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" class="${["public-board-seat", ...kinds].join(" ")}">
          <title>${escapeHtml(player.name)}</title>
          <circle r="${r.toFixed(1)}"/>
          ${seatText({ seat: player.seat, name: isMe ? "我" : player.name, r, note: isUp ? "举手" : player.dead ? (r < 90 ? "" : "已死，") + (player.vote ? "有票" : "无票") : "" })}
        </g>`;
      }).join("")}
    </svg>
    ${day ? `<div class="public-board-facts">
      ${fact("clock", "剩余时间", clock)}
      <p class="is-nomination"><span>当前提名</span> <b>${to ? `${from ? from + " 号" : "?"} → ${to} 号` : "暂无"}</b></p>
      ${ballot ? `<p class="is-ballot"><b>${ballot.state === "locked" ? "正在核对" : "举手中"}${hands ? " · 手机举手 " + hands.length + " 人" : ""}</b></p>` : fact("votes", "得票", nomination && nomination.votes + " 票")}
      ${fact("highest", "最高", highest + " 票")}
      ${fact("threshold", "处决门槛", threshold + " 票")}
    </div>` : ""}
  </section>`;
}

/** The invitation in what a player pasted: the bare code (also after "room-" or 邀请码), or a room link with or without words around it. "" if none. */
export function readInvitation(text) {
  const [, code = ""] = String(text).trim().match(/(?:room-|邀请码[:：]?\s*|^)([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?![a-f0-9-])/i) || [];
  return code.toLowerCase();
}

export function mountBoard(app) {
  const waiting = () => { app.innerHTML = '<p class="board-wait">等待连接，请保持同设备的说书人页面开启。</p>'; };
  waiting();
  const key = location.hash.slice(1);
  if (!key) {
    tidyRooms();
    const last = lastRoom();
    let left = false;
    // Only the part after # differs, so the page has to load again.
    const enter = code => {
      location.replace("/board#room-" + code);
      location.reload();
    };
    app.innerHTML = `<div class="room-join">
      <div class="room-join-cover">
        <img src="/assets/clock-tower-night.jpg" alt="夜里亮着灯的钟楼" width="1200" height="1600">
        <a class="on-cover" href="/" data-link aria-label="返回首页">${icon("back")}</a>
      </div>
      <form class="notes-room room-join-form" novalidate>
        <h1>加入房间</h1>
        <p>扫说书人的二维码可以直接进入，也可以在这里粘贴收到的房间链接或邀请码。不用登录。</p>
        ${last ? `<section class="room-last" data-last-room><p>上次的房间${last.seat ? `，你是<b>${escapeHtml(last.seat)}</b>` : ""}</p>
          <button type="button" class="primary-link">回到上次的房间</button></section>` : ""}
        <label>房间链接或邀请码<input autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></label>
        <p class="room-join-error" role="alert"></p>
        <button class="primary-link" data-join>加入房间</button>
      </form>
    </div>`;
    const input = app.querySelector("input");
    const error = app.querySelector("[role=alert]");
    input.oninput = () => { error.textContent = ""; };
    app.querySelector("form").onsubmit = e => {
      e.preventDefault();
      const code = readInvitation(input.value);
      if (code) return enter(code);
      error.textContent = input.value.trim()
        ? "没有认出邀请码，请粘贴说书人发来的整条房间链接。" : "请先粘贴房间链接或邀请码。";
      input.focus();
    };
    if (last) {
      const card = app.querySelector("[data-last-room]");
      card.querySelector("button").onclick = () => enter(last.code);
      // Closed or expired since: say so instead of leading there.
      import("../rooms/guest.js").then(({ isRoomGone }) => isRoomGone(last.code)).then(gone => {
        if (!gone || left) return;
        forgetRoom(last.code);
        card.textContent = "上次的房间已经关闭或过期。";
      }).catch(() => {});
    }
    return () => { left = true; };
  }
  if (/^room-[a-f0-9-]{36}$/.test(key)) {
    let closed = false, cleanup;
    import("../rooms/guest.js").then(({ join }) => {
      if (!closed) cleanup = join(app, key.slice(5));
    }).catch((error) => {
      if (closed) return;
      reportCaught(error);
      app.innerHTML = '<p class="board-wait">无法加载房间，请刷新重试。</p>';
    });
    return () => { closed = true; cleanup?.(); };
  }
  if (!/^\d+(-\d+){3}$/.test(key) || !window.BroadcastChannel) return;
  const channel = new BroadcastChannel("board-" + key);
  let last = 0;
  channel.onmessage = ({ data }) => {
    last = Date.now();
    if (data) app.innerHTML = '<h1 class="visually-hidden">公共屏幕</h1>' + renderBoard(data);
    else waiting();
  };
  function refresh() {
    if (Date.now() - last > 5000) waiting();
    channel.postMessage("refresh");
  }
  refresh();
  const interval = setInterval(refresh, 1000);
  return () => { clearInterval(interval); channel.close(); };
}
