// 多人房间的多窗口联调：一位说书人（电脑）和几台「手机」（360 / 375 宽，浅色和深色），全程用真页面和内存数据库。
// 先在没有 room_seats 迁移的数据库上开房、认领，再执行迁移、刷新，接着走换座、释放、停止认领、换到别的座位、退出、
// 回到上次的房间、两个标签页、小队自动入座、关房。依赖见 docs/teams.md；从仓库根目录运行，先 npm run build。
//   node scripts/check-room-live.mjs [存放截图的目录]
// 发身份的迁移一直不执行：那时别的都要照常。发身份见 check-room-letters-live.mjs。
import assert from "node:assert/strict";
import { badge, button, chooseMore, claim, device, fits, hostButton, link, live, memo, migrate, missing, more, newGame, open, openGame, query, says, seatRow, shoot, step, swap } from "./lib/room-live.mjs";

const MIGRATION = "20261224000000_room_seats.sql";
const HOST = 1, MEMBERS = [11, 12, 13, 14, 15];

await live(MIGRATION, async (origin) => {
  // ------------------------------------------------------------------ 数据库还没执行迁移
  const desk = await device({ n: HOST, width: 1280 });
  const st = await open(desk);
  const gameId = await newGame(st, origin, "周五局", ["甲", "乙", "丙", "丁", "戊"]);
  await hostButton(st).click();
  const url = await link(st);
  await says(st.locator("dialog p"), "正在同步公共圆桌");
  assert.equal(await st.locator("[data-seats]").isVisible(), false);
  const phoneA = await open(await device({ width: 375 }));
  await phoneA.goto(url);
  await claim(phoneA, "1 号 · 甲");
  await badge(phoneA, "1 号");
  assert.equal(await more(phoneA).isVisible(), false, "还不能退出座位");
  await memo(phoneA).fill("甲说他是厨师");
  await button(phoneA, "保存私人笔记").click();
  await phoneA.getByText("已保存").waitFor();
  await st.waitForTimeout(2500);
  assert.deepEqual([...missing].sort(), ["notes_room_guest", "notes_room_host", "notes_room_phone", "notes_room_play", "notes_room_visit"], "新函数每个页面只试一次");
  step("旧数据库：开房、认领、存笔记照旧");

  // ------------------------------------------------------------------ 执行迁移后刷新
  await migrate(MIGRATION);
  await st.reload(); // 仍停在这一局
  await says(hostButton(st), "同步中 1/5");
  assert.equal(await st.locator("dialog.notes-room").count(), 0, "自动续上不弹窗");
  await phoneA.reload();
  await badge(phoneA, "甲");
  assert.equal(await memo(phoneA).inputValue(), "甲说他是厨师");
  await more(phoneA).locator("summary").click();
  await button(phoneA, "退出座位").waitFor();
  await fits(phoneA);
  await shoot(phoneA, "phone-375-light-more", false);
  await more(phoneA).locator("summary").click();
  await shoot(phoneA, "phone-375-light-seated");
  step("执行迁移、刷新：自动续上，座位和笔记都在");

  const dark = await device({ width: 360, dark: true });
  const phoneB = await open(dark);
  await phoneB.goto(url);
  await phoneB.locator("[data-pick] select").waitFor();
  assert.deepEqual(await phoneB.locator("[data-pick] option").allTextContents(), ["选择你的座位", "2 号 · 乙", "3 号 · 丙", "4 号 · 丁", "5 号 · 戊"]);
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-pick");
  await claim(phoneB, "2 号 · 乙");
  await badge(phoneB, "乙");
  await memo(phoneB).fill("乙的笔记，还没保存");

  // 两个已认领的座位互换
  await swap(st, 1, 2);
  await badge(phoneA, /2 号.*甲/);
  await badge(phoneB, /1 号.*乙/);
  await phoneA.getByText("你现在是「2 号 · 甲」").waitFor();
  assert.equal(await memo(phoneB).inputValue(), "乙的笔记，还没保存");
  await shoot(phoneA, "phone-375-light-swapped");
  await shoot(phoneB, "phone-360-dark-swapped");
  step("互换两个已认领的座位：手机跟着变");

  await hostButton(st).click();
  await seatRow(st, "2 号 · 甲").getByText("匿名认领").waitFor();
  await seatRow(st, "3 号 · 丙").getByText("未认领").waitFor();
  await fits(st);
  await shoot(st, "desk-1280-light-panel", false);
  await st.setViewportSize({ width: 360, height: 780 });
  await fits(st);
  await shoot(st, "desk-360-light-panel", false);
  await st.locator("dialog .room-seats").evaluate((element) => element.scrollIntoView());
  await shoot(st, "desk-360-light-seats", false);
  await st.emulateMedia({ colorScheme: "dark" });
  await shoot(st, "desk-360-dark-seats", false);
  await st.emulateMedia({ colorScheme: "light" });
  await st.setViewportSize({ width: 1280, height: 780 });

  // 停止认领、释放、重新开放
  await button(st, "停止认领").click();
  await button(st, "重新开放认领").waitFor();
  await seatRow(st, "1 号 · 乙").getByRole("button", { name: "释放" }).click();
  await seatRow(st, "1 号 · 乙").getByText("未认领").waitFor();
  assert.match(st.dialogs.at(-1), /释放「1 号 · 乙」/);
  await phoneB.getByText("说书人已把你移出座位").waitFor();
  await phoneB.getByText("说书人已停止认领座位").waitFor();
  assert.equal(await memo(phoneB).inputValue(), "乙的笔记，还没保存");
  await button(phoneB, "复制笔记").click();
  await phoneB.getByText("笔记已复制").waitFor();
  assert.equal(await phoneB.locator("[data-pick]").isVisible(), false);
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-released");
  await button(st, "重新开放认领").click();
  await claim(phoneB, "3 号 · 丙");
  await badge(phoneB, "丙");
  await phoneB.getByText("有未保存的更改").waitFor();
  await button(phoneB, "保存私人笔记").click();
  await phoneB.getByText("已保存").waitFor();
  step("停止认领、释放、重新开放、重新认领");

  // 自己换座、退出，再从加入页回来
  await chooseMore(phoneB, "换座位");
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-switch");
  await claim(phoneB, "4 号 · 丁");
  await badge(phoneB, "丁");
  await memo(phoneB).fill("丁的笔记，直接退出");
  await chooseMore(phoneB, "退出座位");
  await phoneB.getByText("你已退出座位").waitFor();
  await phoneB.goto(origin + "/board");
  await phoneB.locator("[data-last-room]").waitFor();
  assert.equal(await phoneB.title(), "加入房间 · 血染钟楼对局房间");
  await fits(phoneB);
  await shoot(phoneB, "phone-360-dark-join");
  await button(phoneB, "回到上次的房间").click();
  await phoneB.locator("[data-pick] select").waitFor();
  assert.equal(await memo(phoneB).inputValue(), "丁的笔记，直接退出");
  await claim(phoneB, "1 号 · 乙");
  await badge(phoneB, /1 号.*乙/);
  step("换座、退出、回到上次的房间");

  // 去百科再回来
  await button(st, "收起").click();
  await st.evaluate(() => document.querySelector('nav a[href="/roles"]').click()); // 对局页里收着的导航
  await st.waitForURL("**/roles");
  await st.waitForTimeout(2500);
  await st.goBack();
  await says(hostButton(st), "同步中 2/5");
  step("看完百科回来，自动续上");

  // 同一局两个标签页：后打开的接手，关掉它，先前的自己接回来，之后的换座照样发出去
  const visitor = await open(desk);
  await openGame(visitor, origin, gameId);
  await says(hostButton(visitor), "同步中 2/5");
  await says(hostButton(st), "在另一个页面同步");
  await visitor.close();
  await says(hostButton(st), "同步中 2/5");
  await swap(st, 2, 3);
  await badge(phoneA, /3 号.*甲/);
  await swap(st, 2, 3);
  await badge(phoneA, /2 号.*甲/);
  step("后打开的标签页关掉：先前的接回来");

  // 后打开的改过笔记：先前的旧内容盖不掉新的
  const second = await open(desk);
  await openGame(second, origin, gameId);
  await says(hostButton(second), "同步中 2/5");
  await swap(second, 2, 5);
  await badge(phoneA, /5 号.*甲/);
  await st.bringToFront();
  await says(hostButton(st), /在另一个页面同步|未同步，请刷新/);
  await st.waitForTimeout(2500);
  await badge(phoneA, /5 号.*甲/);
  await hostButton(st).click();
  await shoot(st, "desk-1280-other-tab", false);
  await second.close();
  await st.reload();
  await says(hostButton(st), "同步中 2/5");
  await badge(phoneA, /5 号.*甲/);
  step("两个标签页：只有一个在发");

  // ------------------------------------------------------------------ 小队自动入座
  const lobby = async (n, op, target, payload = {}) => (await query(n, "select public.team_lobby($1,$2,$3) as value", [op, target, payload]))[0].value;
  const activity = { nickname: "说书人", kind: "host", mode: "线下", title: "小队局", area: "静安", details: "", fee: "", script: "s001", intro: "",
    starts: new Date(Date.now() - 3600000).toISOString(), ends: new Date(Date.now() + 86400000).toISOString(), minimum: 5, goal: 5, capacity: 5 };
  let created = await lobby(HOST, "create", null, activity);
  if (!created?.id) created = await lobby(HOST, "create", null, { ...activity, starts: new Date(Date.now() + 3600000).toISOString() });
  for (const n of MEMBERS) assert.ok((await lobby(n, "join", created.id, { kind: "player", nickname: "队员" + n })).id);
  await st.goto(`${origin}/teams?id=${created.id}`);
  await button(st, "一键开局").click();
  await st.waitForURL("**/notes");
  const teamUrl = await link(st);
  await seatRow(st, "1 号 · 队员11").waitFor();
  await button(st, "收起").click();
  await swap(st, 1, 2); // 队员 11、12 还没打开过
  const member = await open(await device({ n: MEMBERS[0], width: 375, dark: true }));
  await st.waitForTimeout(2500);
  await member.goto(teamUrl);
  await badge(member, /2 号.*队员11/);
  await fits(member);
  await shoot(member, "phone-375-dark-team");
  const stranger = await open(await device({ width: 360 }));
  await stranger.goto(teamUrl);
  await claim(stranger, "3 号 · 队员13");
  await badge(stranger, "队员13");
  const third = await open(await device({ n: MEMBERS[2], width: 360 }));
  await third.goto(teamUrl);
  await third.getByText("已经被别人认领了").waitFor();
  await fits(third);
  await shoot(third, "phone-360-light-taken");
  await hostButton(st).click();
  await seatRow(st, "2 号 · 队员11").getByText("小队成员本人").waitFor();
  await seatRow(st, "3 号 · 队员13").getByRole("button", { name: "释放" }).click();
  await badge(third, /3 号.*队员13/);
  await stranger.getByText("说书人已把你移出座位").waitFor();
  assert.equal(await member.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("board-guest:"))), false);
  step("小队成员自动入座；被占的释放后自动坐回");

  // 队员在另一个标签页退出登录：座位还在，登录回来就恢复
  const login = await member.evaluate(() => localStorage.getItem("botc-notes-cloud-session-v3"));
  await member.evaluate(() => localStorage.setItem("botc-notes-cloud-session-v3", '{"session":null}'));
  await member.getByText("账号已退出登录").waitFor();
  assert.equal(await member.locator("[data-pick]").isVisible(), false);
  await member.getByRole("link", { name: "去登录" }).waitFor();
  await fits(member);
  await shoot(member, "phone-375-dark-signed-out");
  await member.reload();
  await member.getByText("账号已退出登录").waitFor();
  await member.getByRole("link", { name: "去登录" }).click();
  await member.waitForURL("**/profile#account");
  await member.evaluate((session) => localStorage.setItem("botc-notes-cloud-session-v3", session), login);
  await member.goto(origin + "/board");
  await member.locator("[data-last-room]").getByText(/2 号.*队员11/).waitFor();
  await button(member, "回到上次的房间").click();
  await badge(member, /2 号.*队员11/);
  step("队员退出登录又登录回来：座位还在");

  // ------------------------------------------------------------------ 关房
  await button(st, "关闭房间").click();
  await member.getByText("房间不存在或已关闭").waitFor();
  await fits(member);
  await shoot(member, "phone-375-dark-closed");
  await member.getByRole("link", { name: "重新输入邀请码" }).click();
  await member.getByRole("heading", { name: "加入房间" }).waitFor();
  assert.equal(await member.locator("[data-last-room]").count(), 0);

  // ------------------------------------------------------------------ 20 个座位的面板
  await newGame(st, origin, "大局", Array.from({ length: 20 }, (_, index) => "玩家" + (index + 1)));
  await st.setViewportSize({ width: 360, height: 640 });
  await hostButton(st).click();
  await seatRow(st, "20 号 · 玩家20").waitFor();
  for (const [name, part] of [["top", 0], ["middle", 0.5], ["end", 1]]) {
    const { bar, panel, hit, below } = await st.evaluate((part) => {
      const dialog = document.querySelector("dialog.notes-room");
      dialog.scrollTop = part * (dialog.scrollHeight - dialog.clientHeight);
      const [bar, panel] = [dialog.querySelector("[data-hide-room]"), dialog].map((element) => element.getBoundingClientRect().toJSON());
      const at = (y) => document.elementFromPoint(bar.x + bar.width / 2, y)?.textContent;
      return { bar, panel, hit: at(bar.y + bar.height / 2), below: at(panel.bottom - 8) };
    }, part);
    assert.ok(bar.top >= panel.top && bar.bottom <= panel.bottom && bar.height >= 44 && hit === "收起" && below === "收起",
      `收起 at the ${name}: ${JSON.stringify({ bar, panel, hit, below })}`);
    await shoot(st, `desk-360-light-20-${name}`, false);
  }
  await st.emulateMedia({ colorScheme: "dark" });
  await shoot(st, "desk-360-dark-20", false);
  await button(st, "收起").click();
  step("20 个座位：「收起」一直够得着");
});
console.log("Room live check passed");
