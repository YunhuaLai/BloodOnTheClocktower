// This route accepts only the public projection. It never opens the notes store.
import { reportCaught } from "../error-report.js";
import { lastRoom, forgetRoom, tidyRooms } from "../rooms/guest-store.js";
import { escapeHtml } from "../utils.js";

/**
 * ballot: the vote going on by phone (rooms/guest-votes.js), { from, to, state }. hands: the seats with a hand up, only
 * when the storyteller lets everybody see them; without it nothing here says how many there are.
 */
export function renderBoard(board, now = Date.now(), ballot = null, hands = null) {
  const { players, nomination, day, number, highest, threshold, end, left } = board;
  const seconds = Math.max(0, Math.ceil((end ? end - now : left) / 1000));
  const clock = end || left ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "—";
  const label = ballot ? (ballot.from || "?") + " → " + ballot.to + " 号 · " + (ballot.state === "locked" ? "正在核对" : "举手中") + (hands ? " · 手机举手 " + hands.length + " 人" : "") : nomination ? (nomination.from || "?") + " → " + nomination.to + " 号 · " + nomination.votes + " 票" : "暂无";
  const alive = players.filter(p => !p.dead).length;
  return `<section class="public-board">
    <svg viewBox="0 0 1000 1000" role="img" aria-label="玩家圆桌">
      <circle cx="500" cy="500" r="400" fill="none" stroke="currentColor" opacity=".3"/>
      ${players.map((p, i) => {
        const angle = 2 * Math.PI * i / players.length;
        const name = Array.from(p.name).slice(0, 6).join("");
        return `<g transform="translate(${500 + 400 * Math.sin(angle)} ${500 - 400 * Math.cos(angle)})">
          <title>${escapeHtml(p.name)}</title>
          <circle r="${Math.min(84, 1190 / players.length)}" class="${p.dead ? "dead" : "alive"}${hands?.includes(p.seat) ? " is-up" : ""}"/>
          <text y="-26" font-size="31">${p.seat}</text>
          <text y="9" font-size="${Math.min(28, 110 / (name.length || 1))}">${escapeHtml(name)}</text>
          <text y="40" font-size="20">${hands?.includes(p.seat) ? "举手" : p.dead ? p.vote ? "死亡 · 有票" : "死亡 · 无票" : "存活"}</text>
        </g>`;
      }).join("")}
      <text x="500" y="410" font-size="42">第 ${number} ${day ? "天" : "夜"} · ${alive} 人存活</text>
      <text x="500" y="535" font-size="100">${day ? clock : "夜晚"}</text>
      ${day ? `<text x="500" y="610" font-size="34">当前提名　${label}</text>
      <text x="500" y="675" font-size="34">最高 ${highest} 票　处决门槛 ${threshold} 票</text>` : ""}
    </svg>
  </section>`;
}

/** The invitation in what a player pasted: the bare code (also after "room-" or 邀请码), or a room link with or without words around it. "" if none. */
export function readInvitation(text) {
  const [, code = ""] = String(text).trim().match(/(?:room-|邀请码[:：]?\s*|^)([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?![a-f0-9-])/i) || [];
  return code.toLowerCase();
}

export function mountBoard(app) {
  const waiting = () => { app.textContent = "等待连接，请保持同设备的说书人页面开启。"; };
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
    app.innerHTML = `<form class="notes-room notes-room-join" novalidate>
      <h1>加入房间</h1>
      ${last ? `<section class="room-last" data-last-room><p>上次的房间${last.seat ? `，你是<b>${escapeHtml(last.seat)}</b>` : ""}</p>
        <button type="button" class="primary-link">回到上次的房间</button></section>` : ""}
      <p>扫说书人的二维码可以直接进入，也可以在这里粘贴收到的房间链接或邀请码。不用登录。</p>
      <label>房间链接或邀请码<input autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></label>
      <p class="notes-room-error" role="alert"></p>
      <div><button class="primary-link">加入房间</button><a class="secondary-link" href="/" data-link>返回首页</a></div>
    </form>`;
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
      app.textContent = "无法加载房间，请刷新重试。";
    });
    return () => { closed = true; cleanup?.(); };
  }
  if (!/^\d+(-\d+){3}$/.test(key) || !window.BroadcastChannel) return;
  const channel = new BroadcastChannel("board-" + key);
  let last = 0;
  channel.onmessage = ({ data }) => {
    last = Date.now();
    if (data) app.innerHTML = renderBoard(data);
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
