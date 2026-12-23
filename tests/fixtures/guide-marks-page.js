// 夜间向导里标死亡、中毒、醉酒的按钮：打开一局（guide-page.js），按座位点按钮、看每一行。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");
const { openGuide } = require("./guide-page");

const ROLE_DIR = path.resolve(__dirname, "../../backend/data/library/roles");
const roleFiles = fs.readdirSync(ROLE_DIR);
const readRole = (id) => yaml.load(fs.readFileSync(path.join(ROLE_DIR, roleFiles.find((name) => name.startsWith(`${id}-`))), "utf8"));

/** The guide with buttons of the marks by seat: page.mark(3, "夜里死亡"), page.rows() -> ["3号 占卜师: 夜里死亡*"] (* pressed). */
async function openMarks(t, { seats, ...game }) {
  const page = await openGuide(t, {
    ...game,
    seats: Object.fromEntries(Object.entries(seats).map(([seat, value]) =>
      [seat, { condition: "sober", ...(typeof value === "string" ? { trueRole: value } : value) }])),
  });
  const markButtons = () => page.buttons().filter((button) => button.dataset.notesAction === "guide-mark");
  const seatOf = (button) => page.current().players.find((player) => player.id === button.dataset.markPlayer).seat;
  page.mark = (seat, text, after = 1000) => {
    page.wait(after);
    const button = markButtons().find((item) => seatOf(item) === seat && item.textContent === text);
    assert.ok(button, `${seat}号 ${text} is on the page`);
    page.actions.handleNotesAction(button);
  };
  page.rows = () => page.html().split('<div class="story-guide-mark"').slice(1).map((row) => {
    const label = row.match(/<strong>([^<]*)/)[1];
    return `${label}: ${[...row.matchAll(/<button[^>]*data-mark="[^>]*>([^<]*)/g)].map(([tag, text]) => text + (tag.includes('aria-pressed="true"') ? "*" : "")).join(" ")}`;
  });
  page.choose = (role, ...chosen) => {
    page.goTo(role);
    chosen.forEach((seat) => page.tap("pick-seat", String(seat)));
  };
  page.condition = (seat) => page.player(seat).condition;
  page.status = (seat) => page.player(seat).status;
  return page;
}
/** A change in the grimoire itself, saved like one made in the player's sheet. */
async function byHand(page, seat, field, value) {
  const { updatePlayerField, persistPlayerDraft } = await page.load("notes/notes-player-actions.js");
  updatePlayerField(page.player(seat).id, field, value);
  persistPlayerDraft(page.player(seat).id);
  page.render();
}
const toDay = (page) => page.load("notes/notes-game-actions.js").then(({ setGamePhase }) =>
  setGamePhase(page.current(), "day", page.current().phaseNumber));
const toNight = async (page, number) => {
  const { setGamePhase } = await page.load("notes/notes-game-actions.js");
  setGamePhase(page.current(), "night", number);
  page.render();
};

module.exports = { byHand, openMarks, readRole, toDay, toNight };
