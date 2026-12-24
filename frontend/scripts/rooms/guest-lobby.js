// 玩家手机上的等候室：说书人新开的临时局，点「开始对局」之前代替圆桌。写的都是拿到链接的人本来就看得到的：剧本、名字、谁到了。
import { escapeHtml as html } from "../utils.js";

/** seen：服务器的回答，lobby 是剧本 { mode, name }，说书人的页面还没写来时是空的。mine：自己的座位，没有时是空的。 */
export function renderLobby({ board, taken, lobby }, mine) {
  const script = lobby.mode === "free" ? "不限剧本" : lobby.name || (lobby.mode ? "自定义剧本" : "");
  const { players } = board;
  const arrived = players.filter(({ seat }) => taken.includes(seat)).length;
  return `<section class="room-lobby" aria-label="等候室">
    <h2>等说书人开始</h2>
    <p>${script ? `剧本：<b>${html(script)}</b> · ` : ""}${players.length} 名玩家，已到 <b>${arrived}</b> 名</p>
    <ul>${players.map(({ seat, name }) => {
      const isHere = taken.includes(seat);
      return `<li class="${isHere ? "is-here" : ""}"><b>${seat} 号${name ? " · " + html(name) : ""}</b><span>${mine?.seat === seat ? "你" : isHere ? "已到" : "还没到"}</span></li>`;
    }).join("")}</ul>
    <p>${mine ? "坐好等着就行，开始后这里会换成公共圆桌。" : "请先在上面选你的座位。"}</p>
  </section>`;
}
