// 什么时候可以把本机的对局改写成更新的外层格式。
//
// 断网刷新时，打开的是当前生效的 Service Worker 缓存的那一版页面。刚发布时它还是上一版：这时就改写成新格式，断网后
// 上一版页面读不了，只能整页只读，而线下开局正好常常断网。所以先问生效的 Service Worker：它那一版能读多新的格式
// （frontend/sw.js 的 message 处理；没有这段代码的旧版不会回答）。能读，或者根本没有 Service Worker 可以拿出旧页面，
// 才放行。在那之前照旧写旧格式，什么都不耽误。
//
// 两个兜底，免得永远不放行：等了 GIVE_UP_MS 还不行（例如新版一直装不上）就不再等；旧格式写不下时
// notes-storage.js 会直接改写，不经过这里。

const WAITING_KEY = "botc-notes-format-waiting";
const GIVE_UP_MS = 7 * 24 * 60 * 60 * 1000;
const REPLY_TIMEOUT_MS = 3000;
const RECHECK_MS = 10 * 1000;

let ready = false;
let checking = false;
let replaced = false;
let checkedAt = -Infinity;
let watching = false;

function serviceWorkers() {
  try {
    return globalThis.navigator?.serviceWorker || null;
  } catch {
    return null; // 有的浏览器禁用时读这个属性会抛错
  }
}

/** 断网时打开的页面读得了这个格式吗？同步回答；还不知道时先答 false，并在后台去问，之后再调用就有结果。 */
export function offlineCopyReads(format) {
  if (ready) return true;
  const container = serviceWorkers();
  if (!container) return (ready = true);
  if (!watching) {
    watching = true;
    // 新版 Service Worker 装好后会立刻接管页面。
    container.addEventListener?.("controllerchange", () => {
      replaced = true;
      void check(container, format);
    });
  }
  if (Date.now() - checkedAt >= RECHECK_MS) void check(container, format);
  return ready;
}

async function check(container, format) {
  if (checking || ready) return;
  checking = true;
  checkedAt = Date.now();
  try {
    do {
      // 问到一半换了版本，问的还是旧的那个，要再问一次。
      replaced = false;
      ready = await readable(container, format) || waitedLongEnough();
    } while (replaced && !ready);
  } catch (error) {
    console.warn("Could not ask the service worker which notes it can open", error);
    ready = waitedLongEnough();
  } finally {
    checking = false;
  }
}

async function readable(container, format) {
  const registration = await answerWithin(container.getRegistration());
  const worker = registration?.active || container.controller;
  // 没有生效的 Service Worker：断网就打不开页面，也就不会打开旧的。第一次安装的就是当前版本。
  if (worker && !((await ask(worker))?.notesStorageFormat >= format)) return false;
  window.localStorage.removeItem(WAITING_KEY);
  return true;
}

function ask(worker) {
  const channel = new MessageChannel();
  const reply = new Promise((resolve) => {
    channel.port1.onmessage = (event) => resolve(event.data);
  });
  worker.postMessage({ type: "botc-offline-version" }, [channel.port2]);
  return answerWithin(reply).catch(() => null).finally(() => channel.port1.close());
}

function answerWithin(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error("The service worker did not answer")), REPLY_TIMEOUT_MS);
    }),
  ]).finally(() => window.clearTimeout(timer));
}

function waitedLongEnough() {
  const now = Date.now();
  try {
    const since = Number(window.localStorage.getItem(WAITING_KEY));
    if (since > 0 && since <= now) return now - since >= GIVE_UP_MS;
    window.localStorage.setItem(WAITING_KEY, String(now));
  } catch (error) {
    console.warn("Could not record how long the notes have been waiting to move", error);
  }
  return false;
}
