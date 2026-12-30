// 板子页上的大图：页头的横幅或剧名图、介绍里的封面、「看原版角色表」，和没有图、图打不开的时候。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getEncyclopediaData } = require("../backend/data/encyclopedia-cache.js");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

const loading = Promise.all(["catalog-details", "script-image", "page-meta"].map((name) => import(`../frontend/scripts/${name}.js`)))
  .then((modules) => Object.assign({}, ...modules));

const ALL = ["title", "banner", "cover", "sheet"];
async function getPage(extra) {
  const { buildDetailPage } = await loading;
  const script = { id: "s001", name: "甲", status: "published", roleIds: [], image: "/assets/scripts/s001.jpg", ...extra };
  return buildDetailPage("scripts", script.id, { roles: [], jinxes: [], terms: [], scripts: [script] });
}
const getImages = (html) => [...html.matchAll(/<img [^>]*>/g)].map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value])));
const getHead = (html) => html.match(/<header class="([^"]*)">([\s\S]*?)<\/header>/);

test("a banner stands in the header with its own size, and the name stays as the title", async () => {
  const { html, meta } = await getPage({ art: ALL, bannerSize: [1080, 605] });
  const [, headClass, head] = getHead(html);
  assert.equal(headClass, "detail-head has-art has-title");
  assert.match(head, /<h1><span class="title-drawn">甲<\/span><\/h1>/);
  assert.match(head, /class="detail-line"[\s\S]*data-star="script:s001"[\s\S]*用这个板子开一局/, "all that was there still is");
  const [banner, cover, ...others] = getImages(html);
  assert.deepEqual([banner.src, banner.width, banner.height, banner.alt, banner.loading], ["/assets/scripts/art/s001-banner.webp", "1080", "605", "", undefined]);
  assert.deepEqual([cover.src, cover.width, cover.height, cover.alt, cover.loading], ["/assets/scripts/art/s001-cover.webp", "800", "1080", "甲封面", "lazy"]);
  assert.deepEqual(others, [], "neither the title, which the banner has, nor the picture that the cover replaces, nor the sheet");
  assert.doesNotMatch(html, /style=|onerror/, "the CSP forbids both");
  assert.equal(meta.image, "/assets/scripts/art/s001-banner.webp");

  assert.equal(getHead((await getPage({ art: ALL, bannerSize: [1080, 317] })).html)[1], "detail-head has-art has-strip has-title");
  // A catalog stored on the device from before the size was sent.
  const older = await getPage({ art: ALL });
  assert.equal(getHead(older.html)[1], "detail-head has-art has-title");
  assert.equal(getImages(older.html)[0].height, undefined);
});

test("a phone gets the outlined title instead, and only that one; without a title the banner and the name stay", async () => {
  const { html } = await getPage({ art: ALL, bannerSize: [1080, 605] });
  assert.match(getHead(html)[2], /<picture><source media="\(max-width: 720px\)" srcset="\/assets\/scripts\/art\/s001-title-outline\.webp" \/><img class="script-banner" [^>]*><\/picture>/);

  const banner = getHead((await getPage({ art: ["banner", "cover"], bannerSize: [1080, 605] })).html);
  assert.equal(banner[1], "detail-head has-art");
  assert.match(banner[2], /<h1>甲<\/h1>/);
  assert.doesNotMatch(banner[2], /<picture>|title-outline/);
});

test("what the title picture leaves out of the name is apart from the rest, which a phone hides", async () => {
  const getTitle = async (name) => (await getPage({ art: ["title"], name })).html.match(/<h1[^>]*>(.*)<\/h1>/)[1];
  for (const [drawn, rest] of [
    ["恶魔学院", "V2.0"], ["双重人格", "v1.2.2"], ["意外人选 ", "Ver.1.0"], ["一杯苦酒：", "禁酒令"],
    ["酬神纳吉", "2.3"], ["歌剧魅影", "3.0（鸭镇图标）"], ["氓山走阴", "7.5.1"], ["血色不夜城", "V1.2正式版"], ["9转千层", "2.4.0"], ["群星2 ", "v3"],
    ["暗流涌动", ""], ["Nov 5", ""], ["v2", ""], ["第 2 夜", ""],
  ]) {
    assert.equal(await getTitle(drawn + rest), `<span class="title-drawn">${drawn}</span>${rest}`);
  }
  assert.equal(await getTitle("<i>：$&<b>"), '<span class="title-drawn">&lt;i&gt;：</span>$&amp;&lt;b&gt;');
});

test("only the title as a picture: it takes the banner's place", async () => {
  const { html, meta } = await getPage({ art: ["title"] });
  assert.equal(getHead(html)[1], "detail-head has-art has-title");
  assert.deepEqual(getImages(html).map(({ class: name, src }) => [name, src]), [
    ["script-title-art", "/assets/scripts/art/s001-title.webp"],
    ["detail-image", "/assets/scripts/s001.jpg"],
  ]);
  assert.doesNotMatch(html, /sheet-link/);
  assert.equal("image" in meta, false);
});

test("without any the page is what it was", async () => {
  for (const extra of [{}, { status: "draft" }, { art: [] }]) {
    const { html, meta } = await getPage(extra);
    assert.equal(getHead(html)[1], "detail-head");
    assert.deepEqual(getImages(html).map(({ class: name, src }) => [name, src]), [["detail-image", "/assets/scripts/s001.jpg"]]);
    assert.doesNotMatch(html, /\/art\/|sheet-link|has-art/);
    assert.equal("image" in meta, false);
  }
});

test("the printed sheet is a plain link in 角色, before the names", async () => {
  const { html } = await getPage({ art: ALL, name: '"甲"' });
  assert.match(html, /<h2>角色<\/h2><a class="sheet-link" href="\/assets\/scripts\/art\/s001-sheet\.webp" data-script-sheet="&quot;甲&quot;">看原版角色表<span>版本可能不同<\/span>/);
});

// Width and height of a stored picture, out of the frame itself and not, as image-assets.js has it, out of the file's header.
function readPictureSize(address) {
  const file = fs.readFileSync(path.resolve(__dirname, `../frontend${address}`));
  const start = file.indexOf(Buffer.from([0x9d, 0x01, 0x2a]));
  assert.ok(start > 0, `${address}: no VP8 frame`);
  return [file.readUInt16LE(start + 3), file.readUInt16LE(start + 5)];
}

test("in the real library every picture on a script's page is stored here, and those with a size have the file's own", async () => {
  const { buildDetailPage } = await loading;
  const data = getEncyclopediaData();
  let banners = 0;
  for (const script of data.scripts.filter(({ art }) => art)) {
    const { html } = buildDetailPage("scripts", script.id, data);
    const addresses = [...html.matchAll(/(?:src|srcset|href)="(\/assets\/scripts\/art\/[^"]+)"/g)].map((match) => match[1]);
    addresses.forEach((address) => assert.ok(fs.existsSync(path.resolve(__dirname, `../frontend${address}`)), address));
    assert.equal(html.includes("sheet-link"), script.art.includes("sheet"), script.id);
    for (const { src, width, height } of getImages(html).filter((image) => image.src.includes("/art/") && image.width)) {
      assert.deepEqual([Number(width), Number(height)], readPictureSize(src), src);
    }
    if (script.art.includes("banner")) {
      banners += 1;
      const size = readPictureSize(`/assets/scripts/art/${script.id}-banner.webp`);
      assert.deepEqual(script.bannerSize, size, script.id);
      assert.equal(getHead(html)[1].includes("has-strip"), size[1] < 400, script.id);
    }
  }
  assert.ok(banners > 40);
});

test("the small banner has the same shape; a script without one has none", async () => {
  const { renderScriptBanner } = await loading;
  const html = renderScriptBanner({ id: "s001", art: ALL, bannerSize: [1080, 317] }, { small: true, lazy: true, className: "row-banner" });
  assert.equal(html, '<img class="row-banner" src="/assets/scripts/art/s001-banner-small.webp" width="560" height="164" alt="" data-script-art loading="lazy" decoding="async" />');
  assert.equal(renderScriptBanner({ id: "s044", art: ["title"] }), "");
  assert.match(renderScriptBanner({ id: "s442", art: ALL, bannerSize: [927, 272] }), / width="927" height="272" /);
  assert.equal(renderScriptBanner({ id: "s027" }), "");
});

test("link previews show the banner, other pages the icon", async () => {
  const { getHeadTags } = await loading;
  const getImage = (meta) => getHeadTags(meta, "https://x.test").find(({ key }) => key[1] === "og:image").value;
  assert.equal(getImage((await getPage({ art: ALL })).meta), "https://x.test/assets/scripts/art/s001-banner.webp");
  assert.equal(getImage((await getPage({})).meta), "https://x.test/assets/icons/icon-512.png");
});

test("a banner that does not come is taken away, and the header is one without a picture again", async (t) => {
  const { watchScriptImages } = await loading;
  const previous = global.document;
  t.after(() => { global.document = previous; });
  let onError;
  global.document = { addEventListener: (type, listener) => { onError = listener; }, querySelectorAll: () => [] };
  watchScriptImages();
  const classes = new Set(["detail-head", "has-art", "has-strip", "has-title"]);
  let removed = 0;
  onError({ target: {
    matches: (selector) => selector === "img[data-script-art]",
    closest: () => ({ classList: { remove: (...names) => names.forEach((name) => classes.delete(name)) } }),
    remove: () => { removed += 1; },
  } });
  assert.deepEqual([[...classes], removed], [["detail-head"], 1]);
});

test("a picture that had failed before the script ran is asked for again, so that its error is seen", async (t) => {
  const { watchScriptImages } = await loading;
  const previous = global.document;
  t.after(() => { global.document = previous; });
  const asked = [];
  const picture = (name, attribute, complete, naturalWidth) => ({
    name, attribute, complete, naturalWidth,
    get src() { return `/${name}.webp`; },
    set src(address) { asked.push(address); },
  });
  const pictures = [
    picture("banner-failed", "data-script-art", true, 0),
    picture("cover-failed", "data-initial", true, 0),
    picture("banner-shown", "data-script-art", true, 1080),
    picture("banner-loading", "data-script-art", false, 0),
    picture("other-failed", "data-other", true, 0),
  ];
  global.document = {
    addEventListener: () => {},
    querySelectorAll: (selector) => pictures.filter(({ attribute }) => selector.split(", ").includes(`img[${attribute}]`)),
  };
  watchScriptImages();
  assert.deepEqual(asked, ["/banner-failed.webp", "/cover-failed.webp"]);
});

test("turned or resized to the other width, the picture is asked for again: a browser does not say that it failed", async (t) => {
  const { watchScriptImages } = await loading;
  const previous = { document: global.document, matchMedia: global.matchMedia };
  t.after(() => { Object.assign(global, previous); });
  const asked = [];
  const picture = { complete: true, naturalWidth: 1080, get src() { return "/banner.webp"; }, set src(address) { asked.push(address); } };
  let turn;
  global.document = { addEventListener: () => {}, querySelectorAll: () => [picture] };
  global.matchMedia = (query) => ({ addEventListener: (type, listener) => { turn = () => listener({ type, query }); } });
  watchScriptImages();
  assert.deepEqual(asked, []);
  turn();
  assert.deepEqual(asked, ["/banner.webp"]);
});

// The viewer (sheet-viewer.js) in as much of a browser as it needs. The history has the script's page in it.
async function openViewerPage(t, { hash = "", state = null, hasSheet = true } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-sheet-"));
  for (const name of ["sheet-viewer.js", "double-tap.js", "icons.js", "utils.js"]) {
    fs.copyFileSync(path.resolve(__dirname, "../frontend/scripts", name), path.join(directory, name));
  }
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const previous = { document: global.document, window: global.window };
  t.after(async () => {
    Object.assign(global, previous);
    await removeTempDirectory(directory);
  });
  const element = (extra = {}) => ({ listeners: {}, addEventListener(type, listener) { this.listeners[type] = listener; }, ...extra });
  const dialogs = [];
  const location = { pathname: "/scripts/s001", search: "", hash };
  const page = { back: 0, dialogs, location };
  global.window = {
    location,
    history: {
      state,
      back: () => { page.back += 1; },
      replaceState: (_state, _title, address) => { page.replaced = address; location.hash = ""; },
    },
  };
  global.document = {
    body: { append: (dialog) => dialogs.push(dialog) },
    createElement: () => {
      const parts = new Map();
      return element({
        open: false,
        setAttribute() {},
        querySelector: (selector) => parts.get(selector) || parts.set(selector, element({ selector })).get(selector),
        showModal() { this.open = true; },
        close() { this.open = false; this.listeners.close(); },
        remove() { dialogs.splice(dialogs.indexOf(this), 1); },
      });
    },
  };
  const link = { dataset: { scriptSheet: "<甲>" }, getAttribute: () => "/assets/scripts/art/s001-sheet.webp" };
  const app = { querySelector: () => (hasSheet ? link : null) };
  const viewer = await import(pathToFileURL(path.join(directory, "sheet-viewer.js")).href);
  return Object.assign(page, viewer, { sync: () => viewer.syncSheetViewer(app), press: (selector) => dialogs[0].listeners.click({ target: { closest: (asked) => asked === selector } }) });
}

test("the sheet opens at its own address; closing it is a step back, once however often it is pressed", async (t) => {
  const page = await openViewerPage(t);
  page.sync();
  assert.deepEqual([page.dialogs.length, page.isSheetStep()], [0, false], "nothing is downloaded before it is asked for");
  assert.equal(page.getSheetAddress({ closest: () => null }), "");
  assert.equal(page.getSheetAddress({ closest: () => ({}) }), "/scripts/s001#sheet");

  page.location.hash = "#sheet";
  window.history.state = { inside: true };
  page.sync();
  page.sync();
  const [dialog] = page.dialogs;
  assert.deepEqual([page.dialogs.length, dialog.open, page.isSheetStep()], [1, true, true]);
  assert.match(dialog.innerHTML, /<img src="\/assets\/scripts\/art\/s001-sheet\.webp" [^>]*alt="《&lt;甲&gt;》原版角色表"/);

  page.press("[data-sheet-close]");
  page.press("[data-sheet-close]");
  assert.deepEqual([page.back, dialog.open], [1, true], "it closes when the browser has gone back");
  page.location.hash = "";
  page.sync();
  assert.deepEqual([page.dialogs.length, dialog.open, page.back, page.isSheetStep()], [0, false, 1, false]);
});

test("Esc, and a browser that closes the dialog by itself, go back too", async (t) => {
  const page = await openViewerPage(t, { hash: "#sheet", state: { inside: true } });
  page.sync();
  let prevented = false;
  page.dialogs[0].listeners.cancel({ preventDefault: () => { prevented = true; } });
  assert.deepEqual([prevented, page.back], [true, 1]);
  page.location.hash = "";
  page.sync();

  page.location.hash = "#sheet";
  page.sync();
  page.dialogs[0].close();
  assert.equal(page.back, 2);
  page.location.hash = "";
  page.sync();
  assert.equal(page.dialogs.length, 0);
});

test("opened by its address there is no page to go back to: only the address changes", async (t) => {
  const page = await openViewerPage(t, { hash: "#sheet" });
  page.sync();
  page.press("[data-sheet-close]");
  assert.deepEqual([page.back, page.replaced, page.dialogs.length], [0, "/scripts/s001", 0]);
});

test("the sheet may be of another version than the page: its bar says which one counts", async (t) => {
  const page = await openViewerPage(t, { hash: "#sheet" });
  page.sync();
  assert.match(page.dialogs[0].innerHTML, /<strong>原版角色表<\/strong><span>[^<]*角色以板子页为准<\/span>/);
});

test("再试一次 asks for the picture again, and the focus is not lost with the button", async (t) => {
  const page = await openViewerPage(t, { hash: "#sheet" });
  page.sync();
  const [dialog] = page.dialogs;
  const [image, note, body] = ["img", ".sheet-viewer-note", ".sheet-viewer-body"].map((selector) => dialog.querySelector(selector));
  image.listeners.error();
  assert.equal(image.hidden, true);
  assert.match(note.innerHTML, /<button type="button" data-sheet-retry>再试一次/);

  const focused = [];
  body.focus = () => focused.push(note.textContent);
  page.press("[data-sheet-retry]");
  assert.deepEqual([image.hidden, image.src, note.textContent], [false, "/assets/scripts/art/s001-sheet.webp", "正在加载角色表…"]);
  assert.deepEqual(focused, [undefined], "moved while the button is still there");
  assert.match(dialog.innerHTML, /<div class="sheet-viewer-body" tabindex="0"/, "it can take the focus");
});

test("a script without a sheet ignores the address; leaving for another page closes it and touches nothing", async (t) => {
  const none = await openViewerPage(t, { hash: "#sheet", hasSheet: false });
  none.sync();
  assert.equal(none.dialogs.length, 0);

  const page = await openViewerPage(t, { hash: "#sheet", state: { inside: true } });
  page.sync();
  page.closeSheetViewer();
  assert.deepEqual([page.dialogs.length, page.back, page.replaced], [0, 0, undefined]);
});
