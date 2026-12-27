// 成就：打开这一屏才把新解锁的记成看过；这一趟里它们一直标着「新」。
import { refreshAchievements } from "../achievements/progress.js";
import { renderAchievementDetail, renderAchievements } from "../achievements/render.js";
import { icon } from "../icons.js";
import { getNotesSpaceId } from "../notes-state.js";
import { renderScreenHead, setContent } from "./layout.js";

export function mountAchievements(app) {
  app.innerHTML = `<section class="me achievements">${renderScreenHead("achievements")}
    <div data-part="wall"></div>
    <div class="achievement-detail" id="achievementDetail" role="status" hidden></div>
  </section>`;
  const screen = app.querySelector(".achievements");
  const wall = screen.querySelector('[data-part="wall"]');
  const detail = screen.querySelector(".achievement-detail");
  const seenNow = new Set();
  let items = [];
  let filter = "all";
  let open = "";
  let facts;

  function show() {
    setContent(wall, renderAchievements(items, { filter, open, facts }));
    const item = items.find(({ id }) => id === open);
    detail.hidden = !item;
    setContent(detail, item ? `${renderAchievementDetail(item)}<button type="button" class="me-icon-button" data-detail-close aria-label="收起">${icon("close")}</button>` : "");
  }

  function update() {
    let result;
    try {
      result = refreshAchievements(getNotesSpaceId(), { seen: true });
    } catch {
      setContent(wall, '<p class="me-text">无法读取本机成长档案</p>');
      return;
    }
    result.items.filter((item) => item.isNew).forEach((item) => seenNow.add(item.id));
    items = result.items.map((item) => ({ ...item, isNew: seenNow.has(item.id) }));
    facts = result.facts;
    show();
  }

  screen.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const { achievement, achievementFilter } = button.dataset;
    if (achievementFilter) {
      filter = achievementFilter;
      open = "";
    } else if (achievement) {
      open = open === achievement ? "" : achievement;
    } else if (button.hasAttribute("data-detail-close")) {
      const from = open;
      open = "";
      show();
      wall.querySelector(`[data-achievement="${from}"]`)?.focus({ preventScroll: true });
      return;
    }
    show();
  });
  update();
  return { update, close() {} };
}
