import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../cloud-config.js";
import { renderBoard } from "../routes/board.js";

async function post(path, body, token) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(SUPABASE_URL + path, {
      method: "POST", cache: "no-store", signal: controller.signal,
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.message), { code: data.code });
    return data;
  } finally { clearTimeout(timeout); }
}

const POLL_MS = 2000;
const POLL_MAX_MS = 30000;
const SEAT_TAKEN = "23505"; // unique_violation: notes_seats allows one person per seat

// A room identity never replaces the email account or activates notes sync.
export async function identity(key, create) {
  const saved = JSON.parse(localStorage.getItem(key));
  if (!saved && !create) return null;
  if (saved?.expires_at > Date.now() / 1000 + 60) return saved.access_token;
  const auth = saved ? await post("/auth/v1/token?grant_type=refresh_token", { refresh_token: saved.refresh_token })
    : await post("/auth/v1/signup", { data: {} });
  if (!auth.access_token || !auth.refresh_token || !auth.user?.is_anonymous ||
      (saved && saved.id !== auth.user.id)) throw Error("identity");
  const { access_token, refresh_token, expires_at } = auth;
  localStorage.setItem(key, JSON.stringify({ access_token, refresh_token, expires_at, id: auth.user.id }));
  return access_token;
}

export function join(app, invitation) {
  const key = "board-guest:" + invitation;
  const rpc = (action, extra = {}, token) => post("/rest/v1/rpc/notes_room", { invitation, action, ...extra }, token);
  app.innerHTML = `<div class="notes-room"><p role="status">正在连接…</p>
    <div><select aria-label="座位"></select> <button disabled>匿名认领座位</button></div>
    <div hidden><label>私人笔记<textarea maxlength="10000"></textarea></label><button>保存私人笔记</button></div>
    <small>仅限当前浏览器。共用设备请使用独立浏览器配置。房间关闭或过期后无法找回笔记。</small>
    <p aria-live="polite"></p></div><div></div>`;
  const [controls, board] = app.children;
  const [status, feedback] = controls.querySelectorAll("p");
  const [claim, save] = controls.querySelectorAll("button");
  const select = controls.querySelector("select");
  const memo = controls.querySelector("textarea");
  let stopped, timer, ticker, data, options, busy, mine, polling;
  let delay = POLL_MS;
  function show(row) {
    if (!row?.seat) return;
    mine = row.seat;
    claim.parentNode.hidden = true;
    save.parentNode.hidden = false;
    memo.value = row.memo;
    feedback.textContent = mine + " 号 · 只有你能读取这份笔记";
  }
  claim.onclick = save.onclick = async event => {
    if (busy) return;
    const claiming = event.currentTarget === claim;
    const chosen = Number(select.value);
    const message = memo.value;
    busy = true;
    claim.disabled = save.disabled = true;
    try {
      const token = await identity(key, claiming);
      if (!token) throw Error();
      if (claiming) show(await rpc("claim", { chosen }, token));
      else {
        await rpc("save", { message }, token);
        feedback.textContent = memo.value === message ? mine + " 号 · 已保存" : "仍有未保存的更改";
      }
    } catch (error) {
      feedback.textContent = !claiming ? "保存失败，内容仍在编辑框，请重试。"
        : error.code === SEAT_TAKEN ? "这个座位刚被别人认领，请换一个座位。" : "认领失败，请检查网络后重试。";
    }
    finally { busy = false; save.disabled = false; claim.disabled = !select.value; }
  };
  memo.oninput = () => { feedback.textContent = "有未保存的更改"; };
  function stop() {
    stopped = true;
    clearTimeout(timer);
    clearInterval(ticker);
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
  }
  // Back in front of the player, or back online: ask at once. Hidden pages do not poll at all.
  function wake() {
    clearTimeout(timer);
    if (!document.hidden) {
      delay = POLL_MS;
      refresh();
    }
  }
  async function refresh() {
    if (stopped || polling) return;
    polling = true;
    try {
      data = await rpc("read");
      if (stopped) return;
      delay = POLL_MS;
      status.textContent = data.online ? "已连接" : "说书人暂时离线，显示上次状态";
      board.innerHTML = renderBoard(data.board);
      const free = data.board.players.map(p => p.seat).filter(s => !data.taken.includes(s));
      if (options !== free.join()) {
        const old = select.value;
        options = free.join();
        select.replaceChildren(...free.map(s => new Option(s + " 号", s)));
        if (free.includes(Number(old))) select.value = old;
      }
      if (!busy && !mine) {
        busy = true;
        try {
          const token = await identity(key, false);
          if (token) show(await rpc("mine", {}, token));
        } catch { feedback.textContent = "无法恢复匿名身份，请检查网络或浏览器存储。"; }
        finally { busy = false; claim.disabled = !free.length; }
      }
    } catch (error) {
      if (error.message === "unavailable") {
        stop();
        status.textContent = "房间不存在或已关闭";
        // A plain link: only the part after # differs, so the page has to load again to show the form.
        board.innerHTML = '<p class="notes-room"><a class="secondary-link" href="/board">重新输入邀请码</a></p>';
        claim.disabled = save.disabled = true;
        return;
      }
      status.textContent = "连接中断，自动重试中";
      delay = Math.min(delay * 2, POLL_MAX_MS);
    } finally { polling = false; }
    if (!stopped && !document.hidden) timer = setTimeout(refresh, delay);
  }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  ticker = setInterval(() => { if (data?.board.end) board.innerHTML = renderBoard(data.board); }, 1000);
  refresh();
  return stop;
}
