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
    ".note-icon-button",
    ".notes-seat-picker-action",
    ".notes-game-meta .notes-script-sheet-button",
  ]) {
    assert.ok(tall.includes(selector), selector);
  }
});

test("the buttons and fields of 创建对局 are at least 44px high", () => {
  const rules = [...read("notes/setup.css").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const heightOf = (selector) => {
    const bodies = rules.filter(([, each]) => each.split(",").some((one) => one.trim().replace(/\s+/g, " ") === selector)).map(([, , body]) => body);
    return Number(bodies.join("").match(/(?:min-)?height: (\d+)px/)?.[1]);
  };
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

test("labels on the cycle buttons, the roundtable's badges and its centre are at least 11px", () => {
  const rules = phoneRules("notes/responsive.css");
  for (const selector of [
    ".notes-overview-judgement-controls .notes-cycle-button span",
    ".player-seat-flags b",
    ".player-seat-tags b",
    ".player-roundtable-center span, .player-roundtable-center small",
  ]) {
    const size = rules.filter(([each]) => each === selector).map(([, body]) => Number(body.match(/font-size: (\d+)px/)?.[1])).filter(Boolean);
    assert.ok(size.length && size.every((value) => value >= 11), `${selector}: ${size}`);
  }
});
