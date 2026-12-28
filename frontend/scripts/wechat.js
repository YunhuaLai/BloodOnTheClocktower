// 微信自带的浏览器。那里下载不了文件（点了没有反应），也不能用 Google 登录、打印和开第二个窗口，用到这些的地方先问这里。
// Google 登录另有一份更宽的名单（google-login.js），它不能引用别的模块。
const getAgent = () => globalThis.window?.navigator?.userAgent || "";

export const isWeChat = () => /MicroMessenger/i.test(getAgent());

/** 电脑版微信：能不能下载没有核实过，所以那里还留着「下载文件」。 */
export const isDesktopWeChat = () => isWeChat() && /WindowsWechat|MacWechat|Windows NT|Macintosh/i.test(getAgent());

// 安卓的剪贴板一次最多放大约 1 MB（一个字算两个字节，还和别的程序共用），超过了复制不进去，也不一定报错。
// iPhone 和电脑没有这么小的上限。
export const getCopyLimit = () => (/iPhone|iPad|iPod|Macintosh|Windows NT/i.test(getAgent()) ? 3_000_000 : 300_000);
