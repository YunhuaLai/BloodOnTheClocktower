import "./error-report.js"; // 放在第一个：后面的模块加载时出的错也要听到
import { startApp } from "./router.js";
import { registerServiceWorker } from "./sw-register.js";
import { initThemeToggle } from "./theme.js";
import { getNotesSpaceId, onNotesSpaceChange, startNotesStorage } from "./notes-state.js";

initThemeToggle();
// 不在玩的对局存在 IndexedDB 里，只能异步读：先读进来再画第一页。
startNotesStorage().finally(startApp);
registerServiceWorker();

function connectFriends() {
  if (getNotesSpaceId()) {
    import("./rooms/friends.js").then(module => module.startFriends()).catch(() => {});
  }
}
onNotesSpaceChange(connectFriends);
connectFriends();
