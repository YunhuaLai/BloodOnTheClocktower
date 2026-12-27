// 「我的」下面的几屏，用井号后面的名字打开：/profile#friends。服务端收不到这一段，发出去的都是同一页。
// 标题（page-meta.js）和手机上显示多少导航（site-nav.js）也看这里，所以它不引用别的模块。

export const PROFILE_SCREENS = new Map([
  ["account", "账号和同步"], // 登录的入口，别处的「登录」都链到这里
  ["friends", "好友"],
  ["statistics", "详细统计"],
  ["achievements", "成就"], // 解锁提示里的「查看」
  ["codex", "角色图鉴"],
  ["players", "常用玩家"],
  ["backup", "对局备份"],
  ["storage", "本机存储"],
]);

/** 主页，上面打开着编辑资料的弹层。 */
export const PROFILE_EDIT = "edit";

/** 地址里写的是哪一屏。主页是空的，不认识的名字也当主页。 */
export function getProfileScreen(hash = "") {
  const name = hash.slice(1);
  return name === PROFILE_EDIT || PROFILE_SCREENS.has(name) ? name : "";
}
