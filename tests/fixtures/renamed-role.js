// 改过名字的角色：s037 未来之主的 r4127，「共情着」改成「共情者」，和暗流涌动的 r005 同名。
// 资料里他现在还叫「共情着」（什么时候能改见 backend/data/library/TEMPLATES.md），所以改名前后的两份资料都在这里造，
// 以后真的改了名，用到它的测试照样成立。
const ID = "r4127";
const OLD_NAME = "共情着";
const NEW_NAME = "共情者";

const change = (roles, fields) => roles.map((role) => {
  if (role.id !== ID) return role;
  const { formerNames, ...rest } = role;
  return { ...rest, ...fields };
});

module.exports = {
  beforeRename: (roles) => change(roles, { name: OLD_NAME }),
  afterRename: (roles) => change(roles, { name: NEW_NAME, formerNames: [OLD_NAME] }),
};
