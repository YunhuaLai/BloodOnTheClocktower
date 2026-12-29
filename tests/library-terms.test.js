// 术语表（backend/data/library/terms.yaml）。别名不只是给搜索用：它写在名字旁边，角色能力里第一次出现的地方也会连到那一条
// （catalog-helpers.js 的 renderRichText），所以会连错的词不能收。角色文件里的 termIds 另有一张词表，不跟着术语表变。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");

const { ROLE_TERM_IDS, applyAbilityTermMetadata } = require("../scripts/lib/ability-term-metadata");

const { terms } = yaml.load(fs.readFileSync(path.resolve(__dirname, "../backend/data/library/terms.yaml"), "utf8"));

// "字→术语" for every link in an ability, in the order of the text.
async function getLinks(ability, glossary) {
  const { abilityBlock } = await import("../frontend/scripts/catalog-helpers.js");
  return [...abilityBlock({ ability }, glossary).matchAll(/<a class="inline-term" href="\/terms\/([^"]+)" data-link>([^<]+)<\/a>/g)]
    .map(([, id, text]) => `${text}→${id}`);
}

test("an ability links a term where it is first named, by its name or an alias, and not again", async () => {
  const glossary = [
    { id: "first-night", name: "首夜", aliases: ["首个夜晚"] },
    { id: "night", name: "夜晚" },
    { id: "death", name: "死亡", aliases: [] },
  ];
  assert.deepEqual(
    await getLinks("在你的首个夜晚，选择一名玩家：如果他在首夜死亡，死亡的夜晚由你决定，直到下个夜晚。", glossary),
    ["首个夜晚→first-night", "死亡→death", "夜晚→night"],
  );
  // 「不会死亡」 is one of the phrases set in bold: the 死亡 in it is not the first one.
  assert.deepEqual(await getLinks("他不会死亡。如果他已死亡，", glossary), ["死亡→death"]);
});

test("an ability is text, whatever is written in it", async () => {
  const { abilityBlock } = await import("../frontend/scripts/catalog-helpers.js");
  const html = abilityBlock({ ability: '死亡<img src=x onerror=alert(1)>死亡"&' }, [{ id: "death", name: "死亡" }]);
  assert.ok(html.includes('data-link>死亡</a>&lt;img src=x onerror=alert(1)&gt;死亡&quot;&amp;</p>'), html);
});

test("words that say something else in an ability are not taken for a term", async () => {
  for (const [ability, expected] of [
    ["如果你被恶魔杀死了，", ["恶魔→demon"]], // 死了
    ["你选择的玩家避免死亡。", ["死亡→death"]], // 免死
    ["说书人会将他设置为中毒。", ["说书人→storyteller", "中毒→poisoned"]], // 设置
    ["让所有玩家举手。你会得知一条线索。", []],
  ]) {
    assert.deepEqual(await getLinks(ability, terms), expected, ability);
  }
});

test("a character's termIds have words of their own: they stay the same whatever the glossary says", () => {
  const ids = new Set(terms.map(({ id }) => id));
  assert.deepEqual(ROLE_TERM_IDS.filter((id) => !ids.has(id)), [], "every one of them is a term");

  const role = { type: "minion", ability: "每个夜晚*，你要选择一名在场的玩家：他中毒直到下个黄昏。[+1 外来者]" };
  const getTermIds = (glossary) => applyAbilityTermMetadata({}, role, { terms: glossary, replacements: [] }).termIds;
  assert.deepEqual(getTermIds(terms), ["night", "other-night", "poisoned", "outsider", "minion"]);
  assert.deepEqual(getTermIds([]), getTermIds(terms));
});
