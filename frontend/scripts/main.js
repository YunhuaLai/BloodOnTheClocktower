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
