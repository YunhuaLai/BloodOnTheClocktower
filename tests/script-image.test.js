// 板子配图：打不开的和没有的都换成写着首字的色块，不留裂图图标。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { removeTempDirectory } = require("./fixtures/temp-directory.js");

async function loadModule(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "botc-script-image-"));
  for (const name of ["script-image.js", "utils.js"]) {
    fs.copyFileSync(path.resolve(__dirname, "../frontend/scripts", name), path.join(directory, name));
  }
  fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
  const previous = global.document;
  t.after(async () => {
    global.document = previous;
    await removeTempDirectory(directory);
  });
  return import(pathToFileURL(path.join(directory, "script-image.js")).href);
}

test("a script without a picture gets a block with the first character of its name", async (t) => {
  const { renderScriptImage } = await loadModule(t);
  assert.equal(renderScriptImage({ name: "暗流涌动", image: "" }), '<span class="script-image-missing" aria-hidden="true">暗</span>');
  assert.equal(
    renderScriptImage({ name: "《众星捧月》" }, { className: "detail-image" }),
    '<span class="script-image-missing detail-image" aria-hidden="true">众</span>',
  );
  assert.match(renderScriptImage({ name: "" }), />\?<\/span>$/);
});

test("a logo stored here is marked, so that it is shown whole; photos and other sites' pictures are not", async (t) => {
  const { renderScriptImage } = await loadModule(t);
  const classes = (image, className) => renderScriptImage({ name: "甲", image }, { className }).match(/^<img(?: class="([^"]*)")?/)[1];
  assert.equal(classes("/assets/scripts/s012.webp"), "script-image-logo");
  assert.equal(classes("/assets/scripts/s012.webp", "detail-image"), "detail-image script-image-logo");
  assert.equal(classes("/assets/scripts/s001.jpg", "detail-image"), "detail-image");
  assert.equal(classes("https://x.test/assets/scripts/s012.webp"), undefined);
});

test("a list shows the small copy of a picture stored here; other sites have none", async (t) => {
  const { renderScriptImage } = await loadModule(t);
  const draw = (image) => renderScriptImage({ name: "甲", image }, { small: true });
  const address = (image) => draw(image).match(/ src="([^"]*)"/)[1];
  assert.equal(address("/assets/scripts/s001.jpg"), "/assets/scripts/small/s001.jpg");
  assert.equal(address("/assets/candle-book.jpg"), "/assets/scripts/small/candle-book.jpg");
  assert.equal(address("https://x.test/assets/scripts/s001.jpg"), "https://x.test/assets/scripts/s001.jpg");
  assert.match(draw("/assets/scripts/s012.webp"), /^<img class="script-image-logo" src="\/assets\/scripts\/small\/s012\.webp"/);
});

test("in the lists: the banner, else the title, else the small picture, else the first character; each can give way to it", async (t) => {
  const { renderScriptCardImage } = await loadModule(t);
  const image = "/assets/scripts/s001.jpg";
  const draw = (fields) => renderScriptCardImage({ id: "s001", name: "《甲》", image, ...fields }).replace(/\s+/g, " ");
  const rest = 'data-initial="甲" loading="lazy" decoding="async" />';
  assert.equal(draw({ art: ["title", "banner", "cover"], bannerSize: [1080, 317] }), `<img class="script-card-image" src="/assets/scripts/art/s001-banner-small.webp" alt="" ${rest}`);
  assert.equal(draw({ art: ["title"] }), `<img class="script-card-image script-image-logo" src="/assets/scripts/art/s001-title.webp" alt="" ${rest}`);
  // No art, as in a catalog that was stored before there was any.
  assert.equal(draw({}), `<img class="script-card-image" src="/assets/scripts/small/s001.jpg" alt="《甲》氛围图" ${rest}`);
  assert.equal(draw({ image: "" }), '<span class="script-image-missing script-card-image" aria-hidden="true">甲</span>');
  assert.match(draw({ id: '"><b>', name: '"><i>乙', art: ["banner"] }), /src="\/assets\/scripts\/art\/%22%3E%3Cb%3E-banner-small\.webp" alt="" data-initial="i"/);
});

test("a picture carries what its replacement needs, escaped", async (t) => {
  const { renderScriptImage } = await loadModule(t);
  const html = renderScriptImage({ name: '"><b>甲', image: 'https://x.test/a.png?"><i>' }, { lazy: true });
  assert.match(html, /^<img src="https:\/\/x\.test\/a\.png\?&quot;&gt;&lt;i&gt;" alt="&quot;&gt;&lt;b&gt;甲氛围图"/);
  assert.match(html, /data-initial="b" loading="lazy"/);
  assert.doesNotMatch(renderScriptImage({ name: "甲", image: "/a.png" }), /loading=/);
  assert.doesNotMatch(html, /style=|onerror/, "the CSP forbids both");
});

test("a failed picture is replaced: when it fails, and when it had failed before the script ran", async (t) => {
  const { watchScriptImages } = await loadModule(t);
  const image = (fields = {}) => ({
    className: "detail-image", dataset: { initial: "暗" }, complete: true, naturalWidth: 0, replacedBy: null, asked: 0,
    matches: (selector) => selector === "img[data-initial]",
    replaceWith(node) { this.replacedBy = node; },
    get src() { return "/a.jpg"; },
    set src(address) { if (address === "/a.jpg") this.asked += 1; },
    ...fields,
  });
  const early = image();
  const loaded = image({ naturalWidth: 800 });
  const loading = image({ complete: false });
  let onError;
  global.document = {
    addEventListener: (type, listener, capture) => { if (type === "error" && capture === true) onError = listener; },
    querySelectorAll: () => [early, loaded, loading],
    createElement: () => ({ attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } }),
  };
  watchScriptImages();

  // A lazy picture that was not asked for yet can look like a failed one: loading it again tells them apart.
  assert.deepEqual([early, loaded, loading].map((picture) => [picture.asked, picture.replacedBy]), [[1, null], [0, null], [0, null]]);

  onError({ target: early });
  assert.equal(early.replacedBy.className, "script-image-missing detail-image");
  assert.equal(early.replacedBy.textContent, "暗");
  assert.equal(early.replacedBy.attributes["aria-hidden"], "true");
  assert.equal(loaded.replacedBy, null);
  assert.equal(loading.replacedBy, null);

  onError({ target: loading });
  assert.equal(loading.replacedBy.textContent, "暗");
  const other = image({ matches: () => false });
  onError({ target: other });
  onError({ target: {} }); // window or a text node
  assert.equal(other.replacedBy, null, "other failing elements are left alone");
});
