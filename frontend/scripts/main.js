import { startApp } from "./router.js";
import { registerServiceWorker } from "./sw-register.js";
import { initThemeToggle } from "./theme.js";

initThemeToggle();
startApp();
registerServiceWorker();
