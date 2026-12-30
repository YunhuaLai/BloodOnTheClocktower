// 百科页面的样式里几件看不出来、改别处时容易弄丢的事：打印、贴底的按钮挡住多少、横着拿的手机。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");

const FRONTEND = path.resolve(__dirname, "../frontend");

// The rules of a stylesheet in order: { media, selectors, values }.
function readRules(css, media = "") {
  const rules = [];
  let start = 0;
  for (let index = 0; index < css.length; index += 1) {
    if (css[index] === ";") {
      start = index + 1; // @import
    }
    if (css[index] !== "{") continue;
    const head = css.slice(start, index).trim();
    let depth = 1;
    let end = index + 1;
    for (; depth; end += 1) depth += { "{": 1, "}": -1 }[css[end]] || 0;
    const body = css.slice(index + 1, end - 1);
    if (/^@(media|supports)/.test(head)) {
      rules.push(...readRules(body, `${media} ${head}`.trim()));
    } else if (!head.startsWith("@")) {
      const values = Object.fromEntries(body.split(";").map((line) => line.split(/:(.*)/s).map((part) => part?.trim())).filter(([name]) => name));
      rules.push({ media, selectors: head.split(/,(?![^(]*\))/).map((selector) => selector.trim().replace(/\s+/g, " ")), values });
    }
    index = end - 1;
    start = end;
  }
  return rules;
}

// styles.css imports them all; a later file wins over an earlier one.
const rules = [...fs.readFileSync(path.join(FRONTEND, "styles.css"), "utf8").matchAll(/@import url\("\.\/(styles\/[\w-]+\.css)"\)/g)]
  .flatMap(([, file]) => readRules(fs.readFileSync(path.join(FRONTEND, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")));
const PHONE = "@media (max-width: 720px)";

/** What the last rule for exactly this selector says, within these media only. */
function getValue(selector, property, media = "") {
  return rules.filter((rule) => rule.media === media && rule.selectors.includes(selector) && property in rule.values).at(-1)?.values[property];
}

test("pictures that carry their size as attributes keep their shape: the attribute alone would set the height", () => {
  for (const selector of [".script-banner", ".detail-image.script-cover", ".sheet-viewer-body img"]) {
    assert.equal(getValue(selector, "height"), "auto", selector);
  }
});

test("the lists' pictures have one shape, whatever comes, and it cuts no banner's title", () => {
  const WIDE = "@media (min-width: 721px)";
  const [width, height] = getValue(".script-card-image", "aspect-ratio").split(" / ").map(Number);
  assert.equal(getValue(".script-card-image", "object-fit"), "cover");
  assert.equal(getValue(".script-row > .star-button", "margin-top", WIDE), `calc(100% * ${height} / ${width} + 1px)`, "the star is below the picture");
  // Looked at with all 152: the titles are whole, but for the edge of a letter of s294, while three quarters of a strip's width and two thirds of a 16:9 one's height show.
  const banners = getEncyclopediaData().scripts.filter(({ bannerSize }) => bannerSize);
  assert.ok(banners.length > 40);
  for (const { id, bannerSize } of banners) {
    const ratio = width / height / (bannerSize[0] / bannerSize[1]);
    assert.ok(ratio < 1 ? ratio > 0.75 : 1 / ratio > 0.66, id);
  }
});

test("a title, a logo and a picture from another site are shown whole: most of a draft's are its title", () => {
  for (const whole of ['img.script-card-image:is(.script-image-logo, [src^="http"])', 'img.detail-image[src^="http"]']) {
    assert.equal(getValue(whole, "object-fit"), "contain", whole);
    assert.equal(getValue(whole, "background"), "var(--art-plate)", whole);
  }
  assert.equal(getValue(".detail-image.script-image-logo", "object-fit"), "contain");
});

test("the number of a type fits the band also with four digits", () => {
  const [band] = getValue(".band-group", "grid-template-columns").split(" ");
  assert.ok(4 * 0.62 * px(getValue(".band-count", "font-size")) < px(band), "a bold digit is up to 0.62 of the size wide");
});

test("the icon of a role takes its place before it is there, and stands on a circle where the row has the colour of its type", () => {
  for (const [selector, size] of [[".role-icon", "28px"], [".role-row .role-icon", "40px"]]) {
    assert.deepEqual([getValue(selector, "width"), getValue(selector, "height")], [size, size], selector);
  }
  assert.equal(getValue('.role-names [data-role-name][aria-expanded="true"] .role-icon', "background"), "var(--surface)");
  assert.equal(getValue(".script-page .role-icon", "display", "@media print"), "none", "those not scrolled to have not been downloaded");
  // A row of a script's page or a search result is a narrow place: a placeholder is a <span> like the texts around it.
  assert.equal(getValue(".link-row span", "flex"), undefined);
});

const px = (value) => Number(value.match(/^(\d+)px/)[1]);

test("on paper a script's page has all four parts and every ability, and no bars or buttons", () => {
  const print = "@media print";
  for (const selector of [".topbar", ".page-tabs", ".page-tab", ".script-page > .page-bar", ".back-link", ".detail .star-button", ".detail .script-create", ".script-banner", ".script-title-art", ".sheet-link"]) {
    assert.equal(getValue(selector, "display", print), "none", selector);
  }
  assert.equal(getValue(".has-title .title-drawn", "position", PHONE), "absolute", "on a phone the picture says the name");
  assert.deepEqual(["position", "width", "height", "clip-path"].map((property) => getValue(".has-title .title-drawn", property, print)), ["static", "auto", "auto", "none"], "which is not printed");
  assert.equal(getValue(".script-page .role-names > .role-box", "display", print), "block", "also those that are folded");
  const shown = rules.find((rule) => rule.media === print && rule.values.display === "block" && rule.selectors.some((selector) => selector.includes(".script-panel)")));
  assert.ok(shown, "also those whose tab is not chosen");
  assert.equal(getValue(".script-page .fold-more::details-content", "content-visibility", `@supports selector(::details-content) ${print}`), "visible");

  // Browsers print no grounds, and the light text of the dark palette would be faint on paper.
  const dark = rules.filter((rule) => rule.values["color-scheme"] === "dark");
  assert.equal(dark.length, 2);
  dark.forEach((rule) => assert.match(rule.media, /^@media screen\b/));
});

test("what the keyboard goes to, and an ability that opens, stops above the buttons at the bottom of a phone's screen", () => {
  const getPadding = (selector) => getValue(selector, "scroll-padding", PHONE) || getValue(selector, "scroll-padding-bottom", PHONE);
  const tabs = px(getValue("body", "--site-tabs-height", PHONE).replace("calc(", ""));
  const buttonBar = 2 * px(getValue(".page-bar", "padding", PHONE)) + px(getValue(".page-bar .primary-link", "min-height", PHONE)) + px(getValue(".page-bar", "border-top", PHONE));
  assert.equal(getPadding("html:has(.script-page)"), `47px 0 calc(${tabs}px + ${buttonBar}px + env(safe-area-inset-bottom, 0px))`);

  // 自制剧本 has no navigation below its buttons, but sometimes a line above them.
  const studioBar = 2 * px(getValue(".studio .studio-bar", "padding", PHONE)) + px(getValue(".studio-bar button", "min-height")) + 1;
  assert.ok(getPadding("html:has(.studio)").startsWith(`calc(${studioBar}px + `), `${studioBar}px`);
});

test("角色 / 板子 / 术语 / 规则 stay at the top, and the search sticks right below them", () => {
  assert.equal(getValue(".wiki-tabs", "position"), "sticky");
  assert.equal(getValue(".wiki-tabs", "top"), "var(--sticky-top)");
  assert.equal(getValue(".wiki-tabs", "background"), "var(--paper)");
  const height = px(getValue(".wiki-tabs a", "min-height")) + px(getValue(".wiki-tabs", "border-bottom"));
  assert.equal(getValue(".directory", "--below-tabs"), `calc(var(--sticky-top) + ${height}px)`);
  assert.equal(getValue(".directory-tools", "top", "@media (min-width: 721px)"), "var(--below-tabs)");
  assert.equal(getValue(".directory-search", "top", PHONE), "var(--below-tabs, 0px)", "自制剧本 has the search without the tabs");
  assert.ok(Number(getValue(".wiki-tabs", "z-index")) > Number(getValue(".directory-search", "z-index", PHONE)));
  assert.equal(getValue(".band-text", "top"), "calc(var(--below-tabs, var(--sticky-top)) + 84px)");
  assert.equal(getValue(".rules .band-text", "top"), "calc(var(--below-tabs) + 12px)");
  assert.equal(getValue(".directory-list :is(a, button)", "scroll-margin-top"), "calc(var(--below-tabs) + 72px)");
  // It closes the gap to the tabs. In 自制剧本 it would cover the line under the script's name, which also shows the focus.
  assert.equal(getValue(".directory .directory-search", "box-shadow", PHONE), "0 -1px var(--paper)");
  assert.equal(getValue(".directory-search", "box-shadow", PHONE), undefined);
});

test("on a phone held sideways the tabs, the search and the filters of a directory scroll away", () => {
  // Not on one held upright: with the keyboard open its screen is as low, and the search field is being typed in.
  const low = "@media (min-width: 500px) and (max-height: 500px)";
  assert.equal(getValue(".directory-tools", "position", "@media (min-width: 721px)"), "sticky");
  assert.equal(getValue(".directory-search", "position", PHONE), "sticky");
  assert.equal(getValue(".directory :is(.directory-tools, .directory-search)", "position", low), "static");
  assert.equal(getValue(".wiki-tabs", "position", low), "static");
  assert.equal(getValue(".directory", "--below-tabs", low), "var(--sticky-top)");
  assert.equal(getValue(".band-text", "top", low), "calc(var(--sticky-top) + 12px)", "the type of the roles moves up to the header");
});
