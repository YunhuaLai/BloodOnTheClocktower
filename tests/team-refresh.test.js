const test = require("node:test");
const assert = require("node:assert/strict");

test("refresh retires the old team form before asynchronous route loading", async () => {
  global.document = { querySelector: () => null };
  global.location = { pathname: "/teams", search: "?mine" };
  global.window = { location, localStorage: { getItem: () => null, setItem() {} }, addEventListener() {} };
  const { mountTeams } = await import("../frontend/scripts/routes/teams.js");
  const { ensureNotesState } = await import("../frontend/scripts/notes-state.js");
  ensureNotesState();
  const page = {
    isConnected: true,
    querySelector: () => ({}),
    remove() { this.isConnected = false; },
  };
  const app = { querySelector: () => page };
  const dispose = mountTeams(app, url => {
    assert.equal(url, "/teams?mine");
    dispose(); // router.renderRoute closes the previous route before awaiting its imports
  });
  assert.equal(typeof page.onsubmit,"function");
  await page.onclick({ target: { closest: () => ({ dataset: { op: "reload" } }) } });
  assert.equal(page.isConnected, false);
  assert.equal(page.onsubmit, null);
  assert.equal(page.onclick, null);
});
