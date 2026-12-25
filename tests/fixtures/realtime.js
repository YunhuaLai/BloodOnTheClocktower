// 假的 Supabase Realtime：只认 live-channel.js 会发的那几种消息。测试里用 ring() 发通知、cut() 断开。
const NAME = "realtime:";

/** refuse：拒绝加入（连接数满了）。silent：连上了，但什么也不回。 */
function fakeRealtime() {
  const server = {
    sockets: [], joins: 0, refuse: false, silent: false,
    open: () => server.sockets.filter((socket) => socket.readyState === 1),
    /** 现在真的在听的频道。 */
    topics: () => server.open().flatMap((socket) => [...socket.joined.keys()]).sort(),
    ring(...topics) {
      for (const topic of topics) {
        for (const socket of server.open()) {
          if (socket.joined.has(topic)) socket.receive({ topic: NAME + topic, event: "broadcast", ref: null, payload: { event: "changed", type: "broadcast", payload: {} } });
        }
      }
    },
    cut() { server.open().forEach((socket) => socket.end()); },
    WebSocket: class {
      constructor(url) {
        Object.assign(this, { url, readyState: 0, joined: new Map(), sent: [] });
        server.sockets.push(this);
        setImmediate(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1;
          this.onopen?.();
        });
      }
      receive(packet) { this.onmessage?.({ data: JSON.stringify(packet) }); }
      send(text) {
        const { topic, event, ref } = JSON.parse(text);
        this.sent.push({ topic, event });
        if (server.silent) return;
        const reply = (status) => setImmediate(() => { if (this.readyState === 1) this.receive({ topic, event: "phx_reply", ref, payload: { status, response: {} } }); });
        if (event === "phx_join") {
          server.joins += 1;
          if (!server.refuse) this.joined.set(topic.slice(NAME.length), ref);
          reply(server.refuse ? "error" : "ok");
        } else {
          if (event === "phx_leave") this.joined.delete(topic.slice(NAME.length));
          reply("ok");
        }
      }
      end() {
        this.readyState = 3;
        this.joined.clear();
        this.onclose?.();
      }
      close() {
        this.readyState = 3;
        this.joined.clear();
      }
    },
  };
  return server;
}

/** window 和 document 的监听，同一种可以有几个；listeners.get(种类)() 照先后都叫一遍。 */
function createListeners() {
  const listeners = new Map();
  const set = (type, all) => {
    if (!all.length) return listeners.delete(type);
    listeners.set(type, Object.assign((event) => all.forEach((listener) => listener(event)), { all }));
  };
  const allOf = (type) => listeners.get(type)?.all || [];
  return { listeners, target: {
    addEventListener: (type, listener) => set(type, [...allOf(type), listener]),
    removeEventListener: (type, listener) => set(type, allOf(type).filter((item) => item !== listener)),
  } };
}

module.exports = { createListeners, fakeRealtime };
