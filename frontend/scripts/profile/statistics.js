// 详细统计。内容和对局列表里的是同一份（statistics/view.js）。
import { mountStatistics } from "../statistics/view.js";
import { renderScreenHead } from "./layout.js";

export function mountStatisticsScreen(app) {
  app.innerHTML = `<section class="me">${renderScreenHead("statistics")}<div data-part="statistics"></div></section>`;
  const { update } = mountStatistics(app.querySelector('[data-part="statistics"]'));
  return { update, close() {} };
}
