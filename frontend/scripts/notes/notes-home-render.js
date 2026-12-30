import { getGameScriptName, getGameScriptNames } from "../game-script.js";
import { icon } from "../icons.js";
import { ensureNotesState, getNotesImportOptions } from "../notes-state.js";
import { app, noteModeOptions, state } from "../state.js";
import { renderThemeToggle } from "../theme.js";
import { escapeHtml, getOptionLabel } from "../utils.js";
import { renderIconButton, renderPageBar, renderTile } from "./notes-chrome.js";
import { renderCloudSummary } from "./notes-cloud-render.js";
import { formatPhaseLabel, getAliveCount, getTotalPlayerCount } from "./notes-core.js";
import { renderNotesSaveAlert } from "./notes-save-alert.js";
import { renderSharePanel } from "./notes-share-render.js";
import { renderNotesSheet } from "./notes-sheet.js";
import { renderUnreadNotice } from "./notes-unread-notice.js";

const winnerLabels = { good: "善良获胜", evil: "邪恶获胜" };

const normalizeSearch = (value) => String(value ?? "").normalize("NFKC").toLowerCase();

/** Whether a saved game has every word of the query in its title, its script (by the name it has now or had then) or one of its players' names. */
export function matchesSavedQuery(game, query) {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const texts = [game.title, ...getGameScriptNames(game, state.scripts), ...(game.players || []).map((player) => player.name)].map(normalizeSearch);
  return words.every((word) => texts.some((text) => text.includes(word)));
}

/** The games of the list as it stands: starred ones first, then the latest, only those the search finds. */
export function getShownSavedGames(notes) {
  const query = notes.ui.savedSearchOpen ? notes.ui.savedQuery || "" : "";
  return notes.games
    .filter((game) => matchesSavedQuery(game, query))
    .sort((a, b) => {
      if (Boolean(a.favorite) !== Boolean(b.favorite)) {
        return a.favorite ? -1 : 1;
      }

      return (
        new Date(b.updatedAt || b.createdAt).getTime() -
        new Date(a.updatedAt || a.createdAt).getTime()
      );
    });
}

function renderSavedStatus(game) {
  const phase = formatPhaseLabel(game.phaseType, game.phaseNumber);
  return game.endedAt
    ? escapeHtml(`已结束，${winnerLabels[game.settlement?.winner] || phase}`)
    : `<b>${escapeHtml(phase)}，<span>存活 ${getAliveCount(game)} / ${getTotalPlayerCount(game)}</span></b>`;
}

function renderSavedGame(game, notes) {
  const isSelected = (notes.ui.selectedSavedGameIds || []).includes(game.id);
  const isFavorite = Boolean(game.favorite);
  const id = escapeHtml(game.id);
  const title = escapeHtml(game.title);
  const text = `
        <span class="notes-saved-title"><strong>${title}</strong><small>${escapeHtml(getOptionLabel(noteModeOptions, game.mode))}</small></span>
        <span class="notes-saved-line">${escapeHtml(getGameScriptName(game, state.scripts) || "未选剧本")}，${renderSavedStatus(game)}</span>`;

  // While games are being picked for deleting, the whole row is the checkbox.
  if (notes.ui.savedSelecting) {
    return `
      <label class="notes-saved-item notes-saved-check${isSelected ? " is-selected" : ""}" data-game-id="${id}">
        <input
          type="checkbox"
          data-notes-action="toggle-saved-selection"
          data-game-id="${id}"
          aria-label="选择「${title}」"
          ${isSelected ? "checked" : ""}
        />
        <span class="notes-saved-tick">${icon("check")}</span>
        <span class="notes-saved-card">${text}</span>
      </label>
    `;
  }

  return `
    <article
      class="notes-saved-item${isFavorite ? " is-favorite" : ""}"
      data-game-id="${id}"
    >
      <div class="notes-saved-swipe-actions notes-saved-swipe-actions--star" aria-hidden="true">
        <span>${isFavorite ? "取消星标" : "加星"}</span>
      </div>
      <div class="notes-saved-swipe-actions notes-saved-swipe-actions--delete" aria-hidden="true">
        <span>删除</span>
      </div>
      <div class="notes-saved-swipe" data-swipe-game-id="${id}">
        <button type="button" class="notes-saved-card" data-notes-action="open-game" data-game-id="${id}">${text}
        </button>
        ${renderIconButton({
          name: "star",
          label: `${isFavorite ? "取消星标" : "加星"}「${game.title}」`,
          action: "toggle-game-favorite",
          className: `notes-saved-star${isFavorite ? " is-active" : ""}`,
          "data-game-id": game.id,
          "aria-pressed": isFavorite ? "true" : "false",
        })}
        ${renderIconButton({
          name: "more",
          label: `分享或删除「${game.title}」`,
          action: "open-saved-menu",
          className: "notes-saved-more",
          "data-game-id": game.id,
          "data-sheet-trigger": "saved-menu",
          "aria-haspopup": "dialog",
        })}
      </div>
    </article>
  `;
}

function renderSavedResults(notes) {
  const games = getShownSavedGames(notes);
  const query = notes.ui.savedSearchOpen ? String(notes.ui.savedQuery || "").trim() : "";
  if (!games.length) {
    return `<p class="notes-saved-none" role="status">没有找到“${escapeHtml(query)}”。可以搜局名、剧本或玩家名字。</p>`;
  }
  const current = games.filter((game) => !game.archived);
  const archived = games.filter((game) => game.archived);
  // Opened by hand it stays open when the page is drawn again.
  const wasOpen = !notes.ui.savedQuery && Boolean(document.querySelector?.(".notes-archive[open]"));
  const isOpen = wasOpen || Boolean(query) || notes.ui.selectedSavedGameIds?.length > 0;
  return `
    ${current.map((game) => renderSavedGame(game, notes)).join("")}
    ${archived.length ? `
      <details class="notes-archive" ${isOpen ? "open" : ""}>
        <summary>已归档（${archived.length}）</summary>
        ${archived.map((game) => renderSavedGame(game, notes)).join("")}
      </details>` : ""}
  `;
}

/**
 * The search box keeps its focus (and what an input method is composing): only the list under it is drawn again, and the
 * bar that says how many are selected (setSavedQuery takes the ones out of sight off).
 */
export function refreshSavedGames() {
  const notes = ensureNotesState();
  const slot = document.querySelector?.("[data-saved-results]");
  if (slot) slot.innerHTML = renderSavedResults(notes);
  const bar = document.querySelector?.("[data-saved-bulk]");
  if (bar) bar.innerHTML = renderSelectionButtons(notes);
}

function renderSearch(notes) {
  return `
    <label class="notes-saved-search">
      ${icon("search")}
      <span class="visually-hidden">搜索对局</span>
      <input
        type="search"
        id="savedSearchInput"
        data-saved-query
        value="${escapeHtml(notes.ui.savedQuery || "")}"
        placeholder="搜局名、剧本、玩家名字"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="search"
      />
    </label>
  `;
}

function renderSelectionButtons(notes) {
  const count = (notes.ui.selectedSavedGameIds || []).length;
  return `
      <button type="button" class="secondary-link" data-notes-action="select-all-saved-games">全选</button>
      <button type="button" class="secondary-link" data-notes-action="clear-saved-selection" ${count ? "" : "disabled"}>取消选择</button>
      <button type="button" class="secondary-link danger" data-notes-action="delete-selected-games" ${count ? `aria-label="删除已选择的 ${count} 个对局"` : "disabled"}>删除${count ? ` ${count}` : ""}</button>
      <button type="button" class="secondary-link" data-notes-action="end-saved-selection">完成</button>
  `;
}

// Games of the v1 / v2 app wait on 「我的」 until they are claimed. The list says so: without it a returning user
// sees an empty list and takes the games for lost.
function renderPendingNotice(pending) {
  return pending
    ? `<p class="unread-games">有 ${pending} 局对局来自旧版应用，还没有放进这个列表。<a class="notes-pending-link" href="/profile#account" data-link>去「我的」页认领 ›</a></p>`
    : "";
}

function renderMoreSheet(notes) {
  const hasGames = notes.games.length > 0;
  return renderNotesSheet({
    id: "home-more",
    label: "对局列表的更多操作",
    title: "更多",
    closeAction: "close-menu",
    className: "notes-menu-sheet",
    body: `
      <div class="notes-tiles">
        ${renderTile({ name: "import", label: "导入备份", action: "import-games" })}
        ${renderTile({ name: "export", label: "备份全部", action: "export-all-games", disabled: !hasGames })}
        ${renderTile({ name: "check", label: "批量删除", action: "start-saved-selection", disabled: !hasGames })}
      </div>
      <p class="notes-menu-hint">有备份，或收到了对局文件？点「导入备份」选文件。</p>
      <div class="notes-menu-row"><span>外观</span>${renderThemeToggle("notes-theme-toggle")}</div>
    `,
  });
}

function renderSavedMenuSheet(game) {
  return renderNotesSheet({
    id: "saved-menu",
    label: `「${game.title}」的更多操作`,
    title: `<span class="notes-own-name">${escapeHtml(game.title)}</span>`,
    closeAction: "close-menu",
    className: "notes-menu-sheet",
    body: `
      <div class="notes-tiles">
        ${renderTile({ name: "share", label: "分享", action: "share-game", "data-game-id": game.id })}
        ${renderTile({ name: "delete", label: "删除", action: "delete-saved-game", className: "danger", "data-game-id": game.id })}
      </div>
    `,
  });
}

function renderMenu(notes) {
  if (notes.ui.menu === "home-more") return renderMoreSheet(notes);
  const game = notes.ui.menu === "saved-menu" && notes.games.find(({ id }) => id === notes.ui.menuGameId);
  return game ? renderSavedMenuSheet(game) : "";
}

/** The list of games: 对局大厅. */
export function renderNotesHome(notes) {
  const { pending } = getNotesImportOptions();
  const hasGames = notes.games.length > 0;
  const { savedSearchOpen, savedSelecting } = notes.ui;

  document.title = "对局房间";
  app.innerHTML = `
    <section class="notes-home notes-lobby">
      ${renderPageBar({
        title: "对局",
        actions: `
          ${hasGames ? renderIconButton({ name: "search", label: "搜索对局", action: "toggle-saved-search", "aria-expanded": savedSearchOpen ? "true" : "false" }) : ""}
          ${renderIconButton({ name: "more", label: "导入、备份、批量删除", action: "open-home-more", "data-sheet-trigger": "home-more", "aria-haspopup": "dialog" })}
        `,
      })}
      ${renderNotesSaveAlert("home")}
      <div class="notes-home-actions">
        <button type="button" class="primary-link" data-notes-action="new-game">${icon("create")}创建对局</button>
        <a class="secondary-link" href="/board" data-link>${icon("join")}加入房间</a>
      </div>
      ${hasGames && savedSearchOpen ? renderSearch(notes) : ""}
      ${hasGames && savedSelecting ? `<div class="notes-saved-bulk" role="group" aria-label="批量删除" data-saved-bulk>${renderSelectionButtons(notes)}</div>` : ""}
      ${renderPendingNotice(pending)}
      ${renderUnreadNotice({ empty: hasGames || pending ? "" : "暂无保存对局。" })}
      ${
        hasGames
          ? `<div class="notes-saved-list" id="notesSavedSection" data-saved-results>${renderSavedResults(notes)}</div>`
          : `
            <div class="notes-home-import">
              <span>有备份，或收到了对局文件？</span>
              <button type="button" class="secondary-link" data-notes-action="import-games">${icon("import")}导入备份</button>
            </div>
          `
      }
      ${renderCloudSummary()}
      <input type="file" accept=".json,application/json" data-notes-import hidden />
      ${renderSharePanel() || renderMenu(notes)}
    </section>
  `;
}
