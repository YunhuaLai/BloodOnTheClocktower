// Google 登录：离开本站前记下什么、回来的地址怎么认、换令牌的几种结果，以及登录卡片上的按钮。
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

global.crypto ??= require("node:crypto").webcrypto; // Node 18 没有全局的 crypto

const PENDING_KEY = "botc-google-login";
const SESSION_KEY = "botc-notes-cloud-session-v3";
const USER = { id: "00000000-0000-4000-8000-000000000001", email: "player@example.com" };
const SESSION = { access_token: "access", refresh_token: "refresh", expires_in: 3600, user: USER };

// open(url): the page loaded at that address, with this device's storage. The server knows one code, "good".
async function createDevice(t, { google = true, settingsFail = false, userAgent = "Mozilla/5.0", tokenFail = null } = {}) {
  const names = ["window", "document", "fetch"];
  const previous = names.map((name) => [name, global[name]]);
  const storage = new Map();
  const directories = [];
  const device = { storage, calls: [], left: [], google, settingsFail, tokenFail, storageFull: false };
  let page = null;

  const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  global.fetch = async (url, { body } = {}) => {
    const { pathname, search } = new URL(url);
    device.calls.push({ path: pathname + search, body: body && JSON.parse(body) });
    if (pathname === "/auth/v1/settings") {
      if (device.settingsFail) throw new TypeError("Failed to fetch");
      return reply(200, { external: { email: true, google: device.google } });
    }
    if (search === "?grant_type=pkce") {
      if (device.tokenFail === "network") throw new TypeError("Failed to fetch");
      return JSON.parse(body).auth_code === "good" ? reply(200, SESSION) : reply(400, { msg: "private detail" });
    }
    return reply(200, []);
  };
  global.document = {
    title: "", visibilityState: "visible", addEventListener: () => {},
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
  };

  device.open = async (address) => {
    page?.cloud.resetCloudSyncForTests();
    const events = new Map();
    const timers = [];
    const location = { origin: "https://botc.example", assign: (url) => device.left.push(new URL(url)) };
    const go = (url) => {
      const { pathname, search, hash } = new URL(url, location.origin);
      Object.assign(location, { pathname, search, hash });
    };
    go(address);
    const states = [];
    global.window = {
      location, navigator: { userAgent, onLine: true },
      setTimeout: (run, delay) => timers.push({ run, delay }), clearTimeout: () => {},
      confirm: () => true, alert: () => {},
      addEventListener: (type, listener) => events.set(type, listener),
      history: { state: null, replaceState: (state, _title, url) => { states.push(state); go(url); } },
      localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => {
          if (device.storageFull && key === PENDING_KEY) throw new Error("QuotaExceededError");
          storage.set(key, String(value));
        },
        removeItem: (key) => storage.delete(key),
        get length() { return storage.size; },
        key: (index) => [...storage.keys()][index] ?? null,
      },
    };
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-google-login-"));
    directories.push(directory);
    fs.cpSync(path.resolve(__dirname, "../frontend/scripts"), directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
    const load = (name) => import(pathToFileURL(path.join(directory, name)).href);
    page = {
      login: await load("google-login.js"),
      cloud: await load("notes/notes-cloud.js"),
      render: await load("notes/notes-cloud-render.js"),
      state: () => page.cloud.getCloudState(),
      address: () => location.pathname + location.search + location.hash,
      go, timers, events, states,
    };
    return page;
  };
  // As router.js starts the app, up to the end of the login.
  device.comeBack = async (address) => {
    const opened = await device.open(address);
    opened.captured = opened.login.captureGoogleReturn();
    opened.cloud.initCloudSync();
    for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    return opened;
  };
  device.leave = async (returnPath = "") => {
    const opened = await device.open("/profile");
    opened.login.setLoginReturn(returnPath);
    await opened.cloud.startGoogleLogin();
    return opened;
  };

  t.after(async () => {
    page?.cloud.resetCloudSyncForTests();
    for (const [name, value] of previous) global[name] = value;
    for (const directory of directories) await removeTempDirectory(directory);
  });
  return device;
}

const exchanges = ({ calls }) => calls.filter((call) => call.path.endsWith("grant_type=pkce"));

test("去 Google 再回来：换到会话、进入账号，回到原来要去的地方，授权码不留在地址里", async (t) => {
  const device = await createDevice(t);
  await device.leave("/notes?game=g1&room=1");

  const [url] = device.left;
  assert.equal(url.pathname, "/auth/v1/authorize");
  assert.equal(url.searchParams.get("provider"), "google");
  assert.equal(url.searchParams.get("redirect_to"), "https://botc.example/notes");
  assert.equal(url.searchParams.get("code_challenge_method"), "s256");
  assert.doesNotMatch(url.href, /game|room/, "要回去的地址不发给别人");

  const page = await device.comeBack("/notes?code=good");
  assert.equal(page.captured, true);
  assert.equal(page.address(), "/profile?return=%2Fnotes%3Fgame%3Dg1%26room%3D1#account");
  assert.deepEqual(page.states, [{}]);
  const [{ body }] = exchanges(device);
  assert.equal(body.auth_code, "good");
  assert.equal(createHash("sha256").update(body.code_verifier).digest("base64url"), url.searchParams.get("code_challenge"));
  assert.equal(page.state().signedIn, true);
  assert.equal(page.state().accountEmail, USER.email);
  assert.equal(page.state().busy, false);
  assert.equal(JSON.parse(device.storage.get(SESSION_KEY)).session.user.id, USER.id);
  assert.equal(device.storage.has(PENDING_KEY), false);
});

test("取消、授权码无效、断网、没有记录或放得太久：都留在登录卡片上说明，不显示服务器的原文", async (t) => {
  const cancelled = "error=access_denied&error_description=private+detail";
  const cases = [
    ["取消", `/notes?${cancelled}#${cancelled}&sb=`, /已取消/, 0],
    ["只在 # 里报错", `/notes#${cancelled}`, /已取消/, 0],
    ["云端出错", "/notes?error=server_error&error_description=private+detail", /没有完成/, 0],
    ["授权码无效", "/notes?code=bad", /没有成功/, 1],
    ["断网", "/notes?code=good", /连不上云端/, 1, (device) => { device.tokenFail = "network"; }],
    ["没有记录", "/notes?code=good", /没有完成或已经过期/, 0, (device) => device.storage.delete(PENDING_KEY)],
    ["放得太久", "/notes?code=good", /没有完成或已经过期/, 0, (device) => {
      const pending = JSON.parse(device.storage.get(PENDING_KEY));
      device.storage.set(PENDING_KEY, JSON.stringify({ ...pending, at: pending.at - 11 * 60 * 1000 }));
    }],
  ];
  for (const [name, address, message, requests, change] of cases) await t.test(name, async (t) => {
    const device = await createDevice(t);
    device.storage.set(PENDING_KEY, JSON.stringify({ verifier: "verifier", returnPath: "", at: Date.now() }));
    change?.(device);
    const page = await device.comeBack(address);
    assert.equal(page.address(), "/profile#account", name);
    const state = page.state();
    assert.equal(state.signedIn, false, name);
    assert.equal(state.busy, false, name);
    assert.equal(state.message.tone, "error", name);
    assert.match(state.message.text, message, name);
    assert.doesNotMatch(page.render.renderCloudPanel(), /private/, name);
    assert.equal(exchanges(device).length, requests, name);
    assert.equal(device.storage.has(PENDING_KEY), false, name);
  });
});

test("邮件里的登录链接、分享链接和别的页面不当成 Google 登录", async (t) => {
  const device = await createDevice(t);
  const page = await device.leave();
  for (const address of [
    "/notes#access_token=a&refresh_token=b",
    "/notes#error=access_denied&error_code=otp_expired&error_description=expired",
    "/notes?share=abc", "/notes", "/board?code=good", "/teams?error=x",
  ]) {
    page.go(address);
    assert.equal(page.login.captureGoogleReturn(), false, address);
    assert.equal(page.address(), address);
    assert.equal(page.login.takeGoogleReturn(), null);
  }
  assert.equal(device.storage.has(PENDING_KEY), true, "没走完的那一次还在");
});

test("这时已经登录着账号：保留它，不换", async (t) => {
  const device = await createDevice(t);
  await device.leave();
  const other = { ...SESSION, expires_at: Date.now() / 1000 + 3600, user: { id: "00000000-0000-4000-8000-000000000002", email: "other@example.com" } };
  device.storage.set(SESSION_KEY, JSON.stringify({ session: other }));
  const page = await device.comeBack("/notes?code=good");
  assert.equal(page.state().accountEmail, "other@example.com");
  assert.equal(exchanges(device).length, 0);
});

test("按钮只在云端开着、浏览器也能用时出现；没问到下次再问", async (t) => {
  const button = (page) => {
    const slot = { innerHTML: "" };
    page.render.showGoogleLogin({ querySelector: (selector) => (selector === "[data-google-login]" ? slot : null) });
    return slot.innerHTML.includes('data-notes-action="cloud-google"');
  };
  const device = await createDevice(t, { settingsFail: true });
  const page = await device.open("/profile");
  await page.cloud.checkGoogleLogin();
  assert.equal(button(page), false);
  device.settingsFail = false;
  assert.match(page.render.renderCloudPanel(), /data-google-login><\/div>/);
  // 隐私政策和使用条款是卡片自己的一行，不在后补的按钮位置里：补按钮时不重画正在填的邮箱。
  assert.match(page.render.renderCloudPanel(), /data-google-login><\/div>[\s\S]*<a href="\/privacy" data-link>隐私政策<\/a><a href="\/terms-of-service" data-link>使用条款<\/a>/);
  page.cloud.setCloudDraft("email", "ab");
  let redraws = 0;
  page.cloud.onCloudChange(() => { redraws += 1; });
  await page.cloud.checkGoogleLogin();
  assert.equal(button(page), true);
  assert.equal(redraws, 0, "正在填邮箱时问到了，不重画卡片");
  await page.cloud.checkGoogleLogin();
  assert.equal(device.calls.length, 2, "问到了就不再问");

  for (const options of [{ google: false }, { userAgent: "Mozilla/5.0 (iPhone) MicroMessenger/8.0" }]) await t.test(JSON.stringify(options), async (t) => {
    const other = await createDevice(t, options);
    const opened = await other.open("/profile");
    await opened.cloud.checkGoogleLogin();
    assert.equal(button(opened), false);
    assert.equal(other.calls.length, options.userAgent ? 0 : 1);
  });
});

test("Google 打不开、按返回键回来、存不下记录时，登录卡片都能接着用", async (t) => {
  const device = await createDevice(t);
  const waiting = await device.leave();
  assert.equal(waiting.state().busy, "google");
  assert.match(waiting.render.renderCloudPanel(), /发送登录邮件/, "不写成正在发邮件");
  waiting.timers.at(-1).run();
  assert.equal(waiting.state().busy, false);
  assert.match(waiting.state().message.text, /用邮箱登录/);

  const page = await device.open("/profile");
  page.cloud.initCloudSync();
  await new Promise((resolve) => setImmediate(resolve));
  await page.cloud.startGoogleLogin();
  page.events.get("pageshow")({ persisted: true });
  assert.equal(page.state().busy, false);
  assert.equal(page.state().message, null);

  device.storageFull = true;
  const left = device.left.length;
  await page.cloud.startGoogleLogin();
  assert.equal(device.left.length, left);
  assert.equal(page.state().busy, false);
  assert.match(page.state().message.text, /没能打开/);
});
