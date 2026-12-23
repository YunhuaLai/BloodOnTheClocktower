// 板子的夜序里漏掉的角色：漏了的，夜间向导不给他步骤，说书人记不了他选了谁，也标不了死亡和中毒。
// 只查恶魔：「每个夜晚*，你要选择一名玩家」写得很明确，漏掉的后果也最大。别的角色有被动触发的（莽夫），要人看。

const ACTS_EVERY_NIGHT = /每个夜晚(\*)?，你(?:要|可以|会)?选择/;

/** The demons of a script who choose somebody every night and have no place in its night order: [{ role, night }]. */
function findDemonsWithoutStep(script, roleById) {
  const { first = [], other = [] } = script.nightOrder || {};
  // Without any night order the guide goes by the roles themselves.
  if (!first?.length && !other?.length) return [];
  return (script.roleIds || []).flatMap((id) => {
    const role = roleById.get(id);
    const text = String(role?.ability || "").replace(/\s+/g, "").replace(/,/g, "，");
    const match = role?.type === "demon" ? text.match(ACTS_EVERY_NIGHT) : null;
    if (!match) return [];
    // 「每个夜晚*」 is not the first one.
    return [["first", first], ["other", other]]
      .filter(([night, order]) => !(match[1] && night === "first") && !(order || []).includes(id))
      .map(([night]) => ({ role, night }));
  });
}

module.exports = { findDemonsWithoutStep };
