import { startApp } from "./router.js";
import { registerServiceWorker } from "./sw-register.js";
import { initThemeToggle } from "./theme.js";
import { getNotesSpaceId, onNotesSpaceChange } from "./notes-state.js";

initThemeToggle();
startApp();
registerServiceWorker();

function connectFriends() {
  if (getNotesSpaceId()) {
    import("./rooms/friends.js").then(module => module.startFriends()).catch(() => {});
  }
}
onNotesSpaceChange(connectFriends);
connectFriends();
