// 一局用的是哪个板子、它现在叫什么。对局里存着编号和当时的名字；板子会改名，显示、搜索和统计都用这里取的名字，存着的不改。
// scripts 是要在里面找的板子，一般是 state.scripts；首页没有全部板子，见 catalog-home.js。
import { normalizeMatchText } from "./deduction/role-names.js";

const indexes = new WeakMap();
const formerNamesOf = (script) => (Array.isArray(script?.formerNames) ? script.formerNames : []);
const stored = (game) => (typeof game?.scriptName === "string" ? game.scriptName.trim() : "");

function indexScripts(scripts) {
  let index = indexes.get(scripts);
  if (index?.size !== scripts.length) {
    index = { size: scripts.length, byId: new Map(scripts.map((script) => [script.id, script])), byName: new Map() };
    // 现名后放，盖过别的板子用过的旧名。
    for (const namesOf of [formerNamesOf, ({ en }) => [en], ({ name }) => [name]]) {
      for (const script of scripts) {
        namesOf(script).map(normalizeMatchText).filter(Boolean).forEach((name) => index.byName.set(name, script));
      }
    }
    indexes.set(scripts, index);
  }
  return index;
}

// 先按编号认。没有编号的老对局按完整的名字认，旧名字（formerNames）也算；不用 getGameScript，它找不到时会取名字相近的板子。
// 自选角色和不限剧本的局，名字是自己起的，不认。
function findScript(game, scripts) {
  if (!game || game.scriptMode === "custom" || game.scriptMode === "free") {
    return null;
  }
  const { byId, byName } = indexScripts(scripts);
  return byId.get(game.scriptId) || byName.get(normalizeMatchText(stored(game))) || null;
}

/** 这一局的板子现在的名字；认不出的是存着的名字，没有就是 ""。 */
export function getGameScriptName(game, scripts) {
  return findScript(game, scripts)?.name || stored(game);
}

/** 搜这一局时算数的名字：现在的、当时存下的、旧名或英文名。 */
export function getGameScriptNames(game, scripts) {
  const script = findScript(game, scripts);
  return [...new Set([script?.name, stored(game), script?.en, ...formerNamesOf(script)])].filter(Boolean);
}
