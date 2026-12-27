// check-room-push-live.mjs 和 check-room-lobby-live.mjs 共用的：数页面发了几次请求，量变化多久看得到，在页面里改对局。
import assert from "node:assert/strict";
import fs from "node:fs";
import { step } from "./room-live.mjs";

const docs = fs.readFileSync("docs/rooms.md", "utf8");
/** docs/rooms.md 里标着这个记号的那一段 SQL，照原样执行。 */
export const sqlOf = (mark) => docs.match(new RegExp(`<!-- ${mark} -->\\s*\`\`\`sql\\r?\\n([\\s\\S]*?)\`\`\``))[1];
export const status = (page) => page.locator(".room-guest [role=status], .room-guest p").first();
export const lobby = (page) => page.locator("dialog [data-lobby]");
export const waiting = (page) => page.getByRole("heading", { name: "等说书人开始" });
export const table = (page) => page.locator(".public-board"); // 圆桌和下面的说明

/** 数这个页面发出去的函数调用。 */
export function watch(page) {
  page.calls = [];
  page.on("request", (request) => {
    const name = /\/rpc\/(\w+)/.exec(request.url())?.[1];
    if (name) page.calls.push(name + ":" + (request.postDataJSON().action || ""));
  });
  return page;
}
export const asks = (page) => page.calls.filter((call) => call === "notes_room_visit:state").length;

const times = [];
/** run 之后，要远远早于下一次核对（30 秒）就看到。 */
export async function soon(label, run, ...seen) {
  const from = Date.now();
  await run();
  await Promise.all(seen.map((look) => look()));
  times.push(Date.now() - from);
  assert.ok(times.at(-1) < 6000, `${label}：${times.at(-1)} 毫秒`);
}
export function sum() {
  const sorted = [...times].sort((a, b) => a - b);
  step(`${sorted.length} 种变化，从按下到各台设备都看见：中位 ${sorted[sorted.length >> 1]} 毫秒，最慢 ${sorted.at(-1)} 毫秒`);
}

/** 在页面里改正打开的对局，run 返回 "save" 就保存、重画。 */
export const inGame = (page, run, arg = null) => page.evaluate(`(async () => {
  const base = document.querySelector('script[src*="main.js"]').src;
  const load = (file) => import(new URL(file, base).href);
  const notes = await load("./notes-state.js");
  const result = (${run})(notes.getActiveGame(), ${JSON.stringify(arg)});
  if (result === "save") {
    notes.saveNotesState({ immediate: true });
    (await load("./notes/notes-shell.js")).renderNotesPage();
  }
  return result;
})()`);
export const toPhase = (page, phaseType, phaseNumber) => inGame(page, (game, at) => { Object.assign(game, at); return "save"; }, { phaseType, phaseNumber });
