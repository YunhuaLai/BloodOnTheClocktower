// 「官方 JSON」是文件格式，不是出处：导入新剧本时不再一律标成「官方剧本」（scripts/manage-official-json.js）。
const test = require("node:test");
const assert = require("node:assert/strict");

const { getImportedScriptLabels } = require("../scripts/manage-official-json");

test("a script imported with a named author is labelled as a community script", () => {
  for (const author of ["青衫", " Zets ", "某某桌游社", "Andrew Nathenson", "Ben", "Ben & Jams", "Ben Jammin", "STBenC"]) {
    assert.deepEqual(getImportedScriptLabels(author), { level: "民间自定义剧本", tags: ["民间剧本"] }, author);
  }
});

test("no author, or one that reads as official, gets no label: a person fills it in", () => {
  const authors = [undefined, null, "", "  ", "官方", "官方 · 染·钟楼谜团", "The Pandemonium Institute", "TPI", "Tpi", "clocktower Con US", "Ben Burns", "Steven Medway", "Evin Donohoe"];
  for (const author of authors) {
    assert.deepEqual(getImportedScriptLabels(author), { level: "", tags: [] }, String(author));
  }
});

test("the importer never writes 官方剧本 by itself", () => {
  const labels = ["", "官方", "TPI", "青衫", "Steven Medway"].map(getImportedScriptLabels);
  assert.equal(JSON.stringify(labels).includes("官方剧本"), false);
});
