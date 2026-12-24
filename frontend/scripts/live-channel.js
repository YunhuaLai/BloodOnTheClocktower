// 和 Supabase Realtime 的一条连接，组队大厅（routes/team-live.js）和多人房间（rooms/push.js）共用。只管连上、心跳、断开重连和
// 页面切到后台；收到通知以后查什么、多久补查一次，由用它的地方决定。
//
// 通知里没有内容：收到 changed 只说明「可以去查一次」，查得到什么照旧由各自的接口按身份决定。这里也从不发身份和内容出去。
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./cloud-config.js";

const JOIN_MS = 10000;
const HEARTBEAT_MS = 20000;
const RETRY_MAX_MS = 30000;
const STEADY_MS = 30000; // 连上这么久才算稳了：刚连上就断的，重连要越等越久，不能一秒一次

/** 页面在前台、有网络。不是的话不连，也不用查。 */
export const isAwake = () => !document.hidden && globalThis.navigator?.onLine !== false;

/**
 * 开一条连接（Supabase Realtime v1 的 JSON 协议）。topics：要听哪几个频道，空着就不连。
 *   state(isOnline)：要听的频道全都加入了是 true；断开、换频道、切到后台是 false，每次重连也会再叫一次
 *   changed(topic)：这个频道有变化
 *   resumed()：回到前台或恢复网络，马上要重新连了
 */
export function openChannel(topics, { state, changed, resumed = () => {} }) {
  let wanted = new Set(topics);
  let socket, retry, heartbeat, joining, heartbeatRef;
  let isOnline = false, onlineAt = 0, stopped = false, failures = 0, sequence = 0;
  const joins = new Map(); // 频道 → { ref, isJoined }，只有现在这条连接上的

  const available = () => !stopped && wanted.size > 0 && isAwake();
  const send = (topic, event, payload, ref) => socket.send(JSON.stringify({ topic, event, payload, ref, ...(event === "heartbeat" ? {} : { join_ref: ref }) }));

  function setOnline(next) {
    isOnline = next;
    onlineAt = Date.now();
    state(next);
  }
  function disconnect() {
    clearTimeout(joining);
    clearTimeout(retry);
    clearInterval(heartbeat);
    heartbeat = null;
    heartbeatRef = null;
    joins.clear();
    const old = socket;
    socket = null;
    old?.close();
    setOnline(false);
  }
  function reconnect() {
    if (isOnline && Date.now() - onlineAt > STEADY_MS) failures = 0;
    disconnect();
    if (available()) retry = setTimeout(connect, Math.min(RETRY_MAX_MS, 1000 * 2 ** Math.min(5, failures++)) + Math.random() * 500);
  }
  function join(topic) {
    const ref = String(++sequence);
    joins.set(topic, { ref, isJoined: false });
    clearTimeout(joining);
    joining = setTimeout(reconnect, JOIN_MS);
    send("realtime:" + topic, "phx_join", {
      config: { broadcast: { ack: false, self: false }, presence: { enabled: false }, postgres_changes: [], private: false },
    }, ref);
  }
  function settle() {
    clearTimeout(joining);
    heartbeat ||= setInterval(beat, HEARTBEAT_MS);
    setOnline(true);
  }
  function beat() {
    if (heartbeatRef || socket.readyState !== 1) return reconnect();
    heartbeatRef = String(++sequence);
    send("phoenix", "heartbeat", {}, heartbeatRef);
  }
  function receive(packet) {
    if (packet.topic === "phoenix" && packet.event === "phx_reply" && packet.ref === heartbeatRef) {
      heartbeatRef = null;
      return;
    }
    const topic = String(packet.topic).replace(/^realtime:/, "");
    const own = joins.get(topic);
    if (!own || (packet.event === "phx_close" && packet.ref && packet.ref !== own.ref)) return; // 后一种是刚才离开的那次
    if (["phx_error", "phx_close"].includes(packet.event) || (packet.event === "system" && packet.payload?.status === "error")) return reconnect();
    if (packet.event === "phx_reply" && packet.ref === own.ref && !own.isJoined) {
      if (packet.payload?.status !== "ok") return reconnect();
      own.isJoined = true;
      if ([...joins.values()].some(({ isJoined }) => !isJoined)) return;
      settle();
    }
    if (own.isJoined && packet.event === "broadcast" && packet.payload?.event === "changed") changed(topic);
  }
  function connect() {
    if (!available() || socket || !globalThis.WebSocket) return;
    const url = new URL("/realtime/v1/websocket", SUPABASE_URL);
    url.protocol = "wss:";
    url.searchParams.set("apikey", SUPABASE_PUBLISHABLE_KEY);
    url.searchParams.set("vsn", "1.0.0");
    try { socket = new WebSocket(url.href); }
    catch { return reconnect(); }
    const ws = socket;
    joining = setTimeout(reconnect, JOIN_MS);
    ws.onopen = () => { if (socket === ws) wanted.forEach(join); };
    ws.onmessage = ({ data }) => {
      if (socket !== ws) return;
      let packet;
      try { packet = JSON.parse(data); } catch { return; }
      if (packet) receive(packet);
    };
    ws.onclose = ws.onerror = () => { if (socket === ws) reconnect(); };
  }
  function resume() {
    disconnect();
    failures = 0;
    if (!available()) return;
    resumed();
    connect();
  }

  const events = [[document, "visibilitychange"], [window, "online"], [window, "offline"], [window, "pageshow"]];
  events.forEach(([target, type]) => target.addEventListener(type, resume));
  setOnline(false);
  connect();
  return {
    /** 换成听这几个频道。没有变就什么也不做；还要听的不会断。 */
    listen(topics) {
      const next = new Set(topics);
      if (next.size === wanted.size && [...next].every((topic) => wanted.has(topic))) return;
      const before = wanted;
      wanted = next;
      if (!next.size) return disconnect();
      if (!socket) {
        clearTimeout(retry);
        return connect();
      }
      if (socket.readyState !== 1) return; // 连上以后加入的就是新的这几个
      for (const topic of before) {
        if (next.has(topic)) continue;
        const { ref } = joins.get(topic) || {};
        joins.delete(topic); // 之后它再有什么都不理
        if (ref) send("realtime:" + topic, "phx_leave", {}, ref);
      }
      const added = [...next].filter((topic) => !joins.has(topic));
      if (added.length) {
        setOnline(false);
        added.forEach(join);
      } else if (!isOnline && [...joins.values()].every(({ isJoined }) => isJoined)) {
        settle();
      }
    },
    isOnline: () => isOnline,
    stop() {
      stopped = true;
      disconnect();
      events.forEach(([target, type]) => target.removeEventListener(type, resume));
    },
  };
}
