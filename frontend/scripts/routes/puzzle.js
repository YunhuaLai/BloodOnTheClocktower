// /puzzle：每日推理。?day=2026-12-25 是那一天的题，没有就是今天的；还没到的日子打不开。
// 题目在 puzzle-bank.js，答案、提示和讲解都由求解器现算（puzzle-solver.js、puzzle-explain.js）。
import { announceAchievements } from "../achievements/notify.js";
import { localDay } from "../achievements/store.js";
import { loadBootstrapCatalog } from "../catalog-data.js";
import { icon } from "../icons.js";
import { getNotesSpaceId, onNotesSpaceChange } from "../notes-state.js";
import { PUZZLES } from "../puzzle/puzzle-bank.js";
import { puzzleIndex } from "../puzzle/puzzle-days.js";
import { giveHints, rebut, rebutOthers, verdicts } from "../puzzle/puzzle-explain.js";
import { readPuzzle } from "../puzzle/puzzle-format.js";
import { roleName } from "../puzzle/puzzle-roles.js";
import { solve } from "../puzzle/puzzle-solver.js";
import { countsAsOnTime, readOverview, readProgress, saveProgress, saveSolved } from "../puzzle/puzzle-store.js";
import {
  MARKS, NO_MARK, UNSAVED, listDead, readMarks, renderArchive, renderBrief, renderCenter, renderEndBar, renderExplanation,
  renderGoal, renderHead, renderHints, renderMissing, renderNeighbours, renderRebuttal, renderResult, renderRing, renderRoles, renderSeatName,
  renderSeats, renderTimeline, shareText, shiftMonth,
} from "../puzzle/puzzle-view.js";
import { state } from "../state.js";
import { copyText } from "./team-share.js";

// 圆桌还是列表：换一天的题还是上次选的那种，刷新以后从圆桌开始。宽屏上两种都露出来（puzzle.css）。
let view = "round";

export function mountPuzzle(app) {
  const openedOn = localDay();
  const day = new URLSearchParams(window.location.search).get("day") || openedOn;
  const index = puzzleIndex(day);
  if (!(index >= 0) || day > openedOn) {
    app.innerHTML = renderMissing(puzzleIndex(openedOn) >= 0);
    return () => {};
  }

  // 题库用完了从头再来：长度是整周，星期几的难度不变。
  const puzzle = readPuzzle(PUZZLES[index % PUZZLES.length]);
  const dead = listDead(puzzle);
  let world = null;
  const truth = () => {
    if (!world) [world] = solve(puzzle);
    return world;
  };
  // 点按都由这一层接：离开页面时它连同监听一起丢掉。
  const root = document.createElement("div");
  let progress = {};
  let marks = [];
  let saved = true; // 最近一次有没有存下
  let rejected = ""; // 刚交过的错答案：没改就再交，只是再看一遍理由，不多算一次
  let open = ""; // 按钮条上面打开着什么："hints" 提示，"reason" 刚才那个答案错在哪
  let panel = ""; // 那里现在的内容
  let month = day.slice(0, 7);

  const find = (selector) => root.querySelector(selector);
  const findAll = (selector) => root.querySelectorAll(selector);
  const isOver = () => Boolean(progress.solved || progress.revealed);
  const chosen = () => ({ demon: marks.indexOf("d") + 1, minion: marks.indexOf("m") + 1 });
  const isRejected = () => rejected === `${chosen().demon}-${chosen().minion}`;
  const goTo = (selector, top = find(selector)) => {
    find(selector).focus({ preventScroll: true });
    top.scrollIntoView({ block: "start" });
  };

  function save(change) {
    progress = { ...progress, ...change };
    saved = saveProgress(getNotesSpaceId(), day, saved ? change : progress); // 上次没存下的，这次一起补上
    drawArchive();
  }

  // 换了玩家空间也会重画：上一个人做到哪里、解开没有，都不带过来。
  function draw() {
    progress = readProgress(getNotesSpaceId(), day);
    marks = readMarks(progress.marks, puzzle.size);
    saved = true;
    rejected = open = "";
    root.className = "puzzle";
    root.innerHTML = `${renderHead(day, openedOn)}
      <p class="puzzle-notice" data-notice role="status"></p>
      <div class="puzzle-play">
        <div class="puzzle-side">
          ${renderGoal(puzzle)}${renderTimeline(puzzle)}${renderRing(puzzle, dead)}
          <div class="puzzle-result" data-result></div>
        </div>
        <div class="puzzle-dock">
          <h2 class="visually-hidden" data-seats-title>大家怎么说</h2>
          <ol class="puzzle-seats">${renderSeats(puzzle, dead)}</ol>
          <div data-explanation></div>
          <div class="puzzle-bar" data-bar>
            <div class="puzzle-panel" data-panel role="status"></div>
            <div class="puzzle-bar-row">
              <button type="button" class="puzzle-button" data-action="hints">提示</button>
              <button type="button" class="puzzle-button is-main" data-action="submit"><b>提交</b><span data-chosen></span></button>
            </div>
          </div>
          <div class="puzzle-bar" data-end hidden></div>
        </div>
      </div>
      <details class="puzzle-more puzzle-rules" data-rules><summary>怎么玩${icon("down")}</summary>${renderBrief(puzzle)}</details>
      <details class="puzzle-more puzzle-roles" data-roles><summary>这道题里的角色能力${icon("down")}</summary><ul></ul></details>
      <section class="puzzle-archive">
        <h2 tabindex="-1" data-archive-title>往日题</h2>${renderNeighbours(day, openedOn)}
        <div data-archive></div>
        <p class="visually-hidden" data-month-status role="status"></p>
      </section>`;
    findAll("[data-ring]").forEach((seat, at) => {
      const angle = (2 * Math.PI * at) / puzzle.size;
      seat.style.setProperty("--x", Math.sin(angle).toFixed(4));
      seat.style.setProperty("--y", (-Math.cos(angle)).toFixed(4));
    });
    find("[data-roles]").addEventListener("toggle", showRoles);
    showView();
    choose(1);
    if (isOver()) showEnding();
    sync();
    drawArchive();
  }

  function showView() {
    const isRound = view === "round" && !isOver();
    root.classList.toggle("is-round", isRound);
    root.classList.toggle("is-list", view === "list" && !isOver());
    findAll("[data-view-choice]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.viewChoice === view)));
    // 圆桌下面一次只露出一个人：换了人，读屏软件念他说的话。列表里都看得到，不用念。
    find(".puzzle-seats").setAttribute("aria-live", isRound ? "polite" : "off");
  }

  // 圆桌下面钉着的那一块有多高，看他说了几句、开没开提示。座位滚到看得见的地方时要让开它（puzzle.css）。
  function measureDock() {
    root.style.setProperty("--dock", `${find(".puzzle-dock").offsetHeight}px`);
  }

  // 圆桌上的指针指着他，下面写他说的话。
  function choose(seat) {
    find("[data-hand]").setAttribute("transform", `rotate(${(360 * (seat - 1)) / puzzle.size})`);
    findAll("[data-ring]").forEach((button) => button.setAttribute("aria-pressed", String(Number(button.dataset.ring) === seat)));
    findAll("[data-seat]").forEach((card) => card.classList.toggle("is-chosen", Number(card.dataset.seat) === seat));
    measureDock();
  }

  // 只改变了的部分，不整页重画：手指还在按钮上，焦点不能丢。
  function sync() {
    const shown = isOver() ? marks.map((_, at) => (at + 1 === truth().demon ? "d" : at + 1 === truth().minion ? "m" : "g")) : marks;
    shown.forEach((mark, at) => {
      const seat = at + 1;
      const card = find(`[data-seat="${seat}"]`);
      card.dataset.marked = mark;
      card.querySelectorAll("[data-mark]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.mark === mark)));
      const place = find(`[data-ring="${seat}"]`);
      place.dataset.marked = mark;
      const label = MARKS.find(({ code }) => code === mark)?.label;
      place.setAttribute("aria-label", [
        `${seat} 号`,
        isOver() ? roleName(truth().roles[at]) : `自称${roleName(puzzle.claims[at].role)}`,
        dead[seat],
        !isOver() && label && `标成了${label}`,
      ].filter(Boolean).join("，"));
    });
    const { demon, minion } = chosen();
    find("[data-chosen]").textContent = demon || minion ? `恶魔 ${demon || "?"} 号，爪牙 ${minion || "?"} 号` : "标出恶魔和爪牙，再提交";
    find('[data-action="submit"]').disabled = !demon || !minion;
    find('[data-action="hints"]').textContent = open ? "收起" : "提示";
    find('[data-action="hints"]').setAttribute("aria-expanded", String(Boolean(open)));
    let html = "";
    if (open === "hints") html = renderHints(giveHints(puzzle, truth()), progress.hints);
    if (open === "reason") html = renderRebuttal(rebut(puzzle, demon, minion), { lead: "<strong>不对。</strong>" });
    if (!saved) html += `<p class="puzzle-note">${UNSAVED}</p>`;
    if (html === panel) return; // 没变就不动它，免得读屏软件再念一遍
    panel = html;
    find("[data-panel]").innerHTML = html;
    root.classList.toggle("has-panel", Boolean(html));
    measureDock();
  }

  function mark(seat, code) {
    const current = marks[seat - 1];
    // 恶魔和爪牙各只有一个：标到新的人身上，原来那个就清掉。
    if (code !== "g") marks = marks.map((each) => (each === code ? NO_MARK : each));
    marks[seat - 1] = current === code ? NO_MARK : code;
    save({ marks: marks.some((each) => each !== NO_MARK) ? marks.join("") : "" });
    if (open === "reason" && !isRejected()) open = ""; // 答案改了，那条理由就不作数了
    sync();
  }

  function submit() {
    const { demon, minion } = chosen();
    if (!isRejected()) save({ tries: progress.tries + 1 });
    if (demon !== truth().demon || minion !== truth().minion) {
      rejected = `${demon}-${minion}`;
      open = "reason";
      sync();
      return;
    }
    progress = { ...progress, solved: localDay() };
    saved = saveSolved(getNotesSpaceId(), day, countsAsOnTime(day, openedOn));
    finish();
    announceAchievements();
  }

  function reveal() {
    if (!window.confirm("看了答案，这道题就不算解开。确定要看吗？")) return;
    save({ revealed: true });
    finish();
  }

  function finish() {
    showEnding();
    sync();
    drawArchive();
    goTo("#puzzle-result", root); // 圆桌在最上面，结果写在圆桌中间
  }

  function showEnding() {
    const { days, streak, total } = readOverview(getNotesSpaceId());
    root.classList.add("is-over");
    showView();
    find("[data-bar]").hidden = true;
    find("[data-end]").hidden = false;
    find("[data-end]").innerHTML = renderEndBar(progress);
    find("[data-center]").innerHTML = renderCenter(progress);
    find("[data-result]").innerHTML = renderResult({ world: truth(), progress, streak, total, onTime: days.includes(day), saved });
    find("[data-seats-title]").textContent = "为什么只有这一个答案";
    find("[data-seats-title]").classList.remove("visually-hidden");
    truth().roles.forEach((role, at) => { find(`[data-ring="${at + 1}"] [data-name]`).outerHTML = renderSeatName(role); });
    verdicts(puzzle, truth()).forEach(({ seat, role, kind, text }) => {
      const verdict = find(`[data-seat="${seat}"] [data-verdict]`);
      verdict.hidden = false;
      verdict.dataset.kind = kind;
      verdict.innerHTML = `<strong>${kind === "good" ? "善良" : kind === "poisoned" ? "善良，中毒" : roleName(role)}</strong>${text}`;
    });
    find("[data-explanation]").innerHTML = renderExplanation(puzzle, truth(), rebutOthers(puzzle, truth()));
    tryAnother();
  }

  // 讲解最后的「换个假设试试」。
  function tryAnother() {
    const { demon, minion } = find("[data-try]").elements;
    const result = find("[data-try-result]");
    const [a, b] = [Number(demon.value), Number(minion.value)];
    if (a === b) result.textContent = "恶魔和爪牙是两个人。";
    else if (a === truth().demon && b === truth().minion) result.textContent = "这就是答案，每句话都对得上。";
    else result.innerHTML = renderRebuttal(rebut(puzzle, a, b));
  }

  function drawArchive() {
    find("[data-archive]").innerHTML = renderArchive(month, { today: openedOn, day, overview: readOverview(getNotesSpaceId()) });
  }

  // 能力原文在资料库里，展开时才去取；取不到就只列名字，名字是链接。
  async function showRoles() {
    if (!find("[data-roles]").open) return;
    const fill = () => {
      find("[data-roles] ul").innerHTML = renderRoles(puzzle, new Map(state.roles.map((role) => [role.id, role.ability])));
    };
    fill();
    try {
      await loadBootstrapCatalog();
      fill();
    } catch (error) {
      console.error(error);
    }
  }

  async function share() {
    const { days, streak } = readOverview(getNotesSpaceId());
    const text = shareText({ day, progress, streak, onTime: days.includes(day), url: `${window.location.origin}/puzzle?day=${day}` });
    const status = find("[data-share-status]");
    // 手机上用系统的分享面板；电脑上的面板多半用不上，直接复制。
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    status.textContent = (await copyText(text)) ? "已复制，可以发到群里。" : "没能复制，请截图分享。";
  }

  const actions = {
    submit,
    reveal,
    share,
    hints: () => {
      open = open ? "" : "hints";
      sync();
    },
    "more-hint": () => {
      save({ hints: progress.hints + 1 });
      sync();
      // 按过的那个按钮重画掉了，焦点放到下一条的按钮上。
      (find('[data-action="more-hint"]') || find('[data-action="hints"]')).focus();
    },
    rules: () => {
      find("[data-rules]").open = true;
      goTo("[data-rules] summary");
    },
    archive: () => goTo("[data-archive-title]"),
  };

  root.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button?.dataset.mark) mark(Number(button.closest("[data-seat]").dataset.seat), button.dataset.mark);
    else if (button?.dataset.action) actions[button.dataset.action]();
    else if (button?.dataset.viewChoice) {
      view = button.dataset.viewChoice;
      showView();
    } else if (button?.dataset.ring) {
      const seat = Number(button.dataset.ring);
      choose(seat);
      // 圆桌下面露出来的就是他；列表、宽屏和揭晓以后，翻到他那一行。
      const alone = root.classList.contains("is-round") && !window.matchMedia("(min-width: 961px)").matches;
      find(`[data-seat="${seat}"]`).scrollIntoView({ block: alone ? "nearest" : "center" });
      // 他说得多，那一块变高，会盖住刚点的座位。
      if (alone) button.scrollIntoView({ block: "nearest" });
    } else if (button?.dataset.month) {
      month = shiftMonth(month, Number(button.dataset.month));
      drawArchive();
      find("[data-month-status]").textContent = find("[data-month-name]").textContent;
      (find(`[data-month="${button.dataset.month}"]:not(:disabled)`) || find("[data-month]:not(:disabled)"))?.focus();
    }
  });
  root.addEventListener("change", (event) => {
    if (event.target.closest("[data-try]")) tryAnother();
  });

  app.innerHTML = "";
  app.append(root);
  draw();

  // 页面开着过了零点：题还是这一道，告诉他今天的换了。
  const onVisible = () => {
    if (!document.hidden && day === openedOn && localDay() !== openedOn) {
      find("[data-notice]").innerHTML = `新的一天了。<a data-link data-replace href="/puzzle">去做今天的题</a>`;
    }
  };
  document.addEventListener("visibilitychange", onVisible);
  const stopListening = onNotesSpaceChange(draw);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    stopListening();
  };
}
