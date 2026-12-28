// 已上架的板子和它们用到的角色：下载图片和列缺图清单都从这里算。

const ROLE_LISTS = ["roleIds", "travellerIds", "fabledIds", "tokenIds"];

function getPublishedScripts(data) {
  return (data.scripts || []).filter((script) => (script.status || "published") === "published");
}

/** 角色编号 -> 用到他的已上架板子（旅行者、传奇角色和标记也算），按板子的顺序。 */
function getPublishedRoleScripts(data) {
  const scriptsByRole = new Map();
  for (const script of getPublishedScripts(data)) {
    for (const id of new Set(ROLE_LISTS.flatMap((key) => script[key] || []))) {
      scriptsByRole.set(id, [...(scriptsByRole.get(id) || []), script]);
    }
  }
  return scriptsByRole;
}

module.exports = { getPublishedRoleScripts, getPublishedScripts };
