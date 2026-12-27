// Draws a page again, now with more on it, without disturbing someone who is already reading it: what they opened
// stays open, and what is in the middle of the screen stays where it is although what is above it has grown. With columns
// side by side that can hold for one of them only: the first.
// What a reader has opened on a page (readView) is also put back when they return to it (router.js).

/** What is open on a page: the folded lists by their order, the tab, and the role whose ability is shown. */
export function readView(root) {
  return {
    lists: [...root.querySelectorAll("details")].map((list) => list.open),
    tab: root.querySelector("[data-page-tab]:checked")?.id || "",
    role: root.querySelector('[data-role-name][aria-expanded="true"]')?.dataset.roleName || "",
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

/**
 * A click on a role's name. The name stays under the finger when a box above it closes. What opens below it may be behind
 * the bars at the bottom of the screen: then the page moves up just far enough to show it, or until the name is at the top.
 */
export function toggleRoleBox(root, name) {
  const { top } = name.getBoundingClientRect();
  const isOpen = name.getAttribute("aria-expanded") === "true";
  showRoleBox(root, isOpen ? "" : name.dataset.roleName);
  window.scrollBy({ top: name.getBoundingClientRect().top - top, behavior: "instant" });
  if (isOpen) {
    return;
  }

  // The page says in CSS how much of the screen its bars cover.
  const { scrollPaddingTop, scrollPaddingBottom } = window.getComputedStyle(document.documentElement);
  const box = name.parentElement.nextElementSibling;
  const hidden = box.getBoundingClientRect().bottom - (window.innerHeight - (parseFloat(scrollPaddingBottom) || 0));
  const above = name.getBoundingClientRect().top - (parseFloat(scrollPaddingTop) || 0);
  if (hidden > 0 && above > 0) {
    window.scrollBy({ top: Math.min(hidden, above) });
  }
}

// The sections without another section in them: the blocks and panels a reader sees as one thing.
function getBlocks(root) {
  return [...root.querySelectorAll("section")].filter((section) => !section.querySelector("section"));
}

function getTitle(block) {
  return (block.querySelector("h2, h3") || block.querySelector(".eyebrow"))?.textContent.trim() || "";
}

const getRows = (block) => [...block.querySelectorAll("li")];

/** render replaces what is in root. Sections are recognized by their title, the rows of a list by their number. */
export function redrawInPlace(root, render) {
  const view = readView(root);
  const middle = window.innerHeight / 2;
  const isAtMiddle = (part) => part.getBoundingClientRect().bottom > middle;
  const getTop = (part) => part?.getBoundingClientRect().top;
  const reading = getBlocks(root).find(isAtMiddle);
  const title = reading && getTitle(reading);
  const top = getTop(reading);
  // The rows of a night order get their texts now and are taller then. At the top of the page the first ones are read.
  const rows = reading && window.scrollY > 0 ? getRows(reading) : [];
  const index = rows.findIndex(isAtMiddle);
  const rowTop = getTop(rows[index]);

  render();

  applyView(root, view);
  // Not there any more: it was the note that the details are missing, and they are now in its place.
  const same = title && getBlocks(root).find((block) => getTitle(block) === title);
  if (same) {
    const newRows = index < 0 ? [] : getRows(same);
    const shift = newRows.length && newRows.length === rows.length ? getTop(newRows[index]) - rowTop : getTop(same) - top;
    window.scrollBy({ top: shift, behavior: "instant" });
  }
}
