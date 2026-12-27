// Draws a page again, now with more on it, without disturbing someone who is already reading it: what they opened
// stays open, and the section in the middle of the screen stays where it is although what is above it has grown.
// What a reader has opened on a page (readView) is also put back when they return to it (router.js).

/** What is open on a page: the folded lists by their order, the tab, and the role whose ability is shown. */
export function readView(root) {
  return {
    lists: [...root.querySelectorAll("details")].map((list) => list.open),
    tab: root.querySelector?.("[data-page-tab]:checked")?.id || "",
    role: root.querySelector?.('[data-role-name][aria-expanded="true"]')?.dataset.roleName || "",
  };
}

export function applyView(root, { lists, tab, role }) {
  root.querySelectorAll("details").forEach((list, index) => {
    list.open = list.open || Boolean(lists[index]);
  });
  const input = tab && root.querySelector(`[data-page-tab][id="${tab}"]`);
  if (input) {
    input.checked = true;
  }
  if (role) {
    showRoleBox(root, role);
  }
}

// One at a time: the ability of a role under its name (renderRoleNames in catalog-layout.js). "" closes it.
function showRoleBox(root, id) {
  root.querySelectorAll("[data-role-name]").forEach((name) => {
    const isShown = name.dataset.roleName === id;
    if (isShown !== (name.getAttribute("aria-expanded") === "true")) {
      name.setAttribute("aria-expanded", String(isShown));
      name.parentElement.nextElementSibling.hidden = !isShown;
    }
  });
}

/** A click on a role's name. The name stays under the finger when a box above it closes. */
export function toggleRoleBox(root, name) {
  const { top } = name.getBoundingClientRect();
  showRoleBox(root, name.getAttribute("aria-expanded") === "true" ? "" : name.dataset.roleName);
  window.scrollBy({ top: name.getBoundingClientRect().top - top, behavior: "instant" });
}

// The sections without another section in them: the blocks and panels a reader sees as one thing.
function getBlocks(root) {
  return [...root.querySelectorAll("section")].filter((section) => !section.querySelector("section"));
}

function getTitle(block) {
  return (block.querySelector("h2, h3") || block.querySelector(".eyebrow"))?.textContent.trim() || "";
}

/** render replaces what is in root. Sections are recognized by their title. */
export function redrawInPlace(root, render) {
  const view = readView(root);
  const middle = window.innerHeight / 2;
  const reading = getBlocks(root).find((block) => block.getBoundingClientRect().bottom > middle);
  const title = reading && getTitle(reading);
  const top = reading?.getBoundingClientRect().top;

  render();

  applyView(root, view);
  // Not there any more: it was the note that the details are missing, and they are now in its place.
  const same = title && getBlocks(root).find((block) => getTitle(block) === title);
  if (same) {
    window.scrollBy({ top: same.getBoundingClientRect().top - top, behavior: "instant" });
  }
}
