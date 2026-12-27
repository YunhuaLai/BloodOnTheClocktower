// 手机宽度下的几条底线：输入框不小于 16px（再小 iPhone 点一下就放大整页），常点的按钮 44px，小字不小于 11px。
// 这里只核对样式表里的规则没有被删掉或盖住，真正的尺寸要在浏览器里看。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const styles = path.resolve(__dirname, "../frontend/styles");
const read = (name) => fs.readFileSync(path.join(styles, name), "utf8").replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");

/** The rules inside every @media (max-width: 720px) of a file: [selector, declarations]. */
function phoneRules(name) {
  return [...read(name).matchAll(/@media \(max-width: 720px\) \{\n([\s\S]*?)\n\}/g)]
    .flatMap(([, block]) => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)])
    .map(([, selector, body]) => [selector.trim().replace(/\s+/g, " "), body]);
}

test("every field to type in on the game page is 16px on a phone, whatever its own rule says", () => {
  const rules = phoneRules("notes/responsive.css");
  const [, body] = rules.find(([selector]) => selector.startsWith("body.notes-route :is(.notes-home, .notes-setup, .notes-shell, dialog) :is(input"));
  assert.match(body, /font-size: 16px;/);
  // No later or more specific phone rule makes a field of the list small again.
  const small = rules.filter(([selector, each]) => /input|select|textarea/.test(selector) && /font-size: (?:[0-9]|1[0-5])px/.test(each));
  assert.deepEqual(small.map(([selector]) => selector), []);
  // Zooming by hand stays possible.
  const html = fs.readFileSync(path.join(styles, "../index.html"), "utf8");
  assert.ok(!/maximum-scale|user-scalable/.test(html));
});

test("tags, seat picker actions and icon buttons are 44px high on a phone", () => {
  const tall = phoneRules("notes/responsive.css")
    .filter(([, body]) => /min-height: 44px;/.test(body))
    .flatMap(([selector]) => selector.split(",").map((each) => each.trim()));
  for (const selector of [
    ".note-tag",
    ".notes-seat-picker-action",
  ]) {
    assert.ok(tall.includes(selector), selector);
  }
  // 横过来的手机比 720px 宽，也要点得到：在哪里都这么高。
  assert.ok(readSizes("notes/layout.css")(".note-icon-button") >= 44);
});

test("the narrowest phone keeps the buttons of the bar 44px wide; 清空 above the seats is as wide", () => {
  const block = /@media \(max-width: 347px\) \{\n([\s\S]*?)\n\}/.exec(read("notes/game.css"))[1];
  assert.doesNotMatch(block, /[\s;{]width:/, "nothing in the bar is narrower than elsewhere");
  // What the name of the phase gives to the steps on both sides leaves 44px of it.
  const overlap = Number(/margin-inline: -(\d+)px/.exec(block)[1]);
  assert.ok(Number(/min-width: (\d\d+)px/.exec(block)[1]) - 2 * overlap >= 44);
  assert.ok(readSizes("notes/chrome.css")(".notes-icon-button", "width") >= 44);
  assert.ok(readSizes("notes/story.css")(".story-setup-hint button", "min-width") >= 44);
});

test("the field of 提醒标记 looks like every other field", () => {
  const rules = [...read("notes/layout.css").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector]) => selector.split(",").map((each) => each.trim()));
  for (const suffix of ["", ":focus"]) {
    const shared = rules.find((selectors) => selectors.includes(".note-field input" + suffix));
    assert.ok(shared.includes(".story-field > input" + suffix));
  }
});

/** What the rules of a file say about a selector: its height, or another property in px. */
function readSizes(name) {
  const rules = [...read(name).matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return (selector, property = "(?:min-)?height") => {
    const bodies = rules.filter(([, each]) => each.split(/,(?![^(]*\))/).some((one) => one.trim().replace(/\s+/g, " ") === selector)).map(([, , body]) => body);
    return Number(bodies.join("").match(new RegExp(`(?:^|[\\s;])${property}: (\\d+)px`))?.[1]);
  };
}

test("the buttons and fields of 创建对局 are at least 44px high", () => {
  const heightOf = readSizes("notes/setup.css");
  for (const selector of [
    ".notes-setup-choice",
    ".notes-setup-script-chip",
    ".notes-setup .notes-setup-search input",
    ".notes-setup-step",
    ".notes-setup-more > summary",
    ".notes-setup .note-icon-button",
    ".notes-setup .notes-role-picker-actions .note-icon-button",
    ".notes-role-picker-item",
    ".notes-custom-role-chip",
    ".notes-setup-footer .primary-link",
  ]) {
    assert.ok(heightOf(selector) >= 44, `${selector}: ${heightOf(selector)}`);
  }
});

test("the bars, the seats and the choices of the game page are at least 44px high", () => {
  for (const [file, selectors] of Object.entries({
    "notes/chrome.css": [".notes-icon-button", ".notes-segment"],
    "notes/game.css": [".notes-phase-name", ".notes-dock-button", ".notes-tab", ".notes-timer-strip-open", ".notes-phase-choice"],
    // The number of a seat is as high as its row.
    "notes/players.css": [".notes-seat-row", ".notes-seat-row .notes-cycle-button", ".notes-choice"],
    "notes/record.css": [".notes-phase-chip"],
    "notes/player-roleinfo.css": [".notes-seat-option"],
    "notes/timeline-tabs.css": [".notes-voter-chip"],
  })) {
    const heightOf = readSizes(file);
    for (const selector of selectors) assert.ok(heightOf(selector) >= 44, `${file} ${selector}: ${heightOf(selector)}`);
  }
});

test("the seats' names, badges and captions are at least 11px", () => {
  for (const [file, selectors] of Object.entries({
    "notes/players.css": [
      ".notes-ring-seat > span", ".notes-ring.is-crowded .notes-ring-seat > span", ".notes-ring.is-full .notes-ring-seat > span",
      ":is(.notes-ring-badges, .notes-ring-marks) b",
    ],
    "notes/player-roleinfo.css": [".notes-seat-option small"],
    "notes/dial.css": [".notes-dial-centre span"],
  })) {
    const sizeOf = readSizes(file);
    for (const selector of selectors) assert.ok(sizeOf(selector, "font-size") >= 11, `${file} ${selector}: ${sizeOf(selector, "font-size")}`);
  }
});

test("small things on the player's page keep their touch size: the row's claim, folds of a sheet, 详情, the number of players", () => {
  const rules = (name) => [...read(name).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector.trim().replace(/\s+/g, " "), body]);
  const heightOf = (name, selector) => {
    const found = rules(name).filter(([each]) => each === selector);
    assert.ok(found.length, selector);
    return Number(/min-(?:height|width): (\d+)px/.exec(found.map(([, body]) => body).join(";"))?.[1]);
  };
  // 一行两样上下挨着：合起来占满整行（69px），不留空隙也不重叠。
  assert.equal(heightOf("notes/players.css", ".notes-seat-text > .notes-seat-claim:has(+ .notes-seat-note)"), 40);
  assert.equal(heightOf("notes/players.css", ".notes-seat-note"), 28);
  assert.equal(heightOf("notes/players.css", ".notes-player-detail details > summary:not(.notes-seat-editor-summary)"), 44);
  assert.equal(heightOf("notes/players.css", ".notes-seat-panel-head .notes-text-button"), 44);
  assert.equal(heightOf("notes/setup.css", "body.notes-route .notes-setup .notes-setup-form .notes-setup-count select"), 44);
});
