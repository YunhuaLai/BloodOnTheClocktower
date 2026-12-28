const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

test("offline QR and a separate anonymous identity survive room reconnects", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"rooms-"));
  t.after(() => removeTempDirectory(dir));
  fs.writeFileSync(path.join(dir,"package.json"),'{"type":"module"}');
  for (const file of ["rooms/guest.js","rooms/guest-store.js","rooms/guest-letters.js","rooms/guest-own.js","rooms/guest-votes.js","rooms/push.js","rooms/guest-lobby.js","live-channel.js","notes/notes-storyteller-tap-guard.js","rooms/qr.js","routes/board.js","utils.js","icons.js","account-leaving.js","cloud-config.js","copy-text.js","error-report.js","page-routes.js"]) {
    fs.mkdirSync(path.dirname(path.join(dir,file)),{ recursive:true });
    fs.copyFileSync(path.join("frontend/scripts", file),path.join(dir,file));
  }
  const load = name => import(pathToFileURL(path.join(dir,"rooms",name)).href);
  const qr = (await load("qr.js")).default(0,"M");
  qr.addData("https://example.org/board#room-00000000-0000-4000-8000-000000000001");
  qr.make();
  assert.match(qr.createDataURL(4), /^data:image\/gif;base64,/);
  const { identity } = await load("guest.js");
  const store = new Map();
  global.localStorage = { getItem: key => store.get(key) || null, setItem: (key,value) => store.set(key,value) };
  t.after(() => { delete global.localStorage; });
  const calls = [];
  t.mock.method(global,"fetch",async url => {
    calls.push(new URL(url).pathname);
    return { ok:true,json:async () => ({ user:{id:"guest",is_anonymous:true},access_token:"token",
      refresh_token:"refresh", expires_at:calls.length === 1 ? 0 : Date.now()/1000+3600 }) };
  });
  assert.equal(await identity("room",false),null);
  assert.equal(await identity("room",true),"token");
  assert.equal(await identity("room",false),"token");
  assert.equal(await identity("room",false),"token");
  assert.deepEqual(calls,["/auth/v1/signup","/auth/v1/token"]);
  assert.deepEqual([...store.keys()],["room"]);
});
