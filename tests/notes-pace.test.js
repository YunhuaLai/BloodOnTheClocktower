// 同步把长计算分成小段，段与段之间让出主线程（notes-pace.js）。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { afterEach, test } = require("node:test");

const source = fs.readFileSync(require.resolve("../frontend/scripts/notes/notes-pace.js"));
const pace = import(`data:text/javascript;base64,${source.toString("base64")}`);
const saved = { scheduler: globalThis.scheduler, document: globalThis.document };

afterEach(() => Object.assign(globalThis, saved));

function fakePage({ visible, postTask = true }) {
  const asked = [];
  globalThis.document = { visibilityState: visible ? "visible" : "hidden" };
  globalThis.scheduler = { yield: async () => { asked.push("yield"); } };
  if (postTask) globalThis.scheduler.postTask = async (task, { priority }) => { asked.push(priority); task(); };
  return asked;
}

test("on a page that is looked at, the rest waits until what was typed is on the screen", async () => {
  const { yieldToPage } = await pace;
  const asked = fakePage({ visible: true });
  await yieldToPage();
  assert.deepEqual(asked, ["background"]);
});

test("a page in the background, or a browser without postTask, does not have to wait for idle time", async () => {
  const { yieldToPage } = await pace;
  for (const page of [{ visible: false }, { visible: true, postTask: false }]) {
    const asked = fakePage(page);
    await yieldToPage();
    assert.deepEqual(asked, ["yield"]);
  }
  delete globalThis.scheduler;
  await yieldToPage(); // MessageChannel
});

test("a pause waits only when the slice is used up, and then checks whether to go on", async () => {
  const { createPace } = await pace;
  const asked = fakePage({ visible: true });
  const pause = createPace(() => { throw new Error("stop"); });
  await pause();
  assert.deepEqual(asked, []);
  const until = performance.now() + 12;
  while (performance.now() < until);
  await assert.rejects(pause, /stop/);
  assert.deepEqual(asked, ["background"]);
});
