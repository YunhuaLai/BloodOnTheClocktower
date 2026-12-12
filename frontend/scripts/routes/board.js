// This route accepts only the public projection. It never opens the notes store.
import { escapeHtml } from "../utils.js";

export function renderBoard(board, now = Date.now()) {
  const { players, nomination, day, number, highest, threshold, end, left } = board;
  const seconds = Math.max(0, Math.ceil((end ? end - now : left) / 1000));
  const clock = end || left ? Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "—";
  const label = nomination ? (nomination.from || "?") + " → " + nomination.to + " 号 · " + nomination.votes + " 票" : "暂无";
  const alive = players.filter(p => !p.dead).length;
  return `<section class="public-board">
    <svg viewBox="0 0 1000 1000" role="img" aria-label="玩家圆桌">
      <circle cx="500" cy="500" r="400" fill="none" stroke="currentColor" opacity=".3"/>
      ${players.map((p, i) => {
        const angle = 2 * Math.PI * i / players.length;
        const name = Array.from(p.name).slice(0, 6).join("");
        return `<g transform="translate(${500 + 400 * Math.sin(angle)} ${500 - 400 * Math.cos(angle)})">
          <title>${escapeHtml(p.name)}</title>
          <circle r="${Math.min(84, 1190 / players.length)}" class="${p.dead ? "dead" : "alive"}"/>
          <text y="-26" font-size="31">${p.seat}</text>
          <text y="9" font-size="${Math.min(28, 110 / (name.length || 1))}">${escapeHtml(name)}</text>
          <text y="40" font-size="20">${p.dead ? p.vote ? "死亡 · 有票" : "死亡 · 无票" : "存活"}</text>
        </g>`;
      }).join("")}
      <text x="500" y="410" font-size="42">第 ${number} ${day ? "天" : "夜"} · ${alive} 人存活</text>
      <text x="500" y="535" font-size="100">${day ? clock : "夜晚"}</text>
      ${day ? `<text x="500" y="610" font-size="34">当前提名　${label}</text>
      <text x="500" y="675" font-size="34">最高 ${highest} 票　处决门槛 ${threshold} 票</text>` : ""}
    </svg>
  </section>`;
}

export function mountBoard(app) {
  document.title = "公共屏幕";
  const waiting = () => { app.textContent = "等待连接，请保持同设备的说书人页面开启。"; };
  waiting();
  const key = location.hash.slice(1);
  if (!key) {
    app.innerHTML = '<form class="notes-room"><label>邀请码或链接<input required></label><button>加入房间</button></form>';
    app.querySelector("form").onsubmit = e => {
      e.preventDefault();
      const code = app.querySelector("input").value.trim().split("#room-").pop();
      if (/^[a-f0-9-]{36}$/.test(code)) {
        location.replace("/board#room-" + code);
        location.reload();
      }
      else alert("邀请码格式错误");
    };
    return;
  }
  if (/^room-[a-f0-9-]{36}$/.test(key)) {
    let closed = false, cleanup;
    import("../rooms/guest.js").then(({ join }) => {
      if (!closed) cleanup = join(app, key.slice(5));
    }).catch(() => { if (!closed) app.textContent = "无法加载房间，请刷新重试。"; });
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
