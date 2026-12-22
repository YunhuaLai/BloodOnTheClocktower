// Draws a page again, now with more on it, without disturbing someone who is already reading it: lists they
// opened stay open, and the section in the middle of the screen stays where it is although what is above it
// has grown.

// The sections without another section in them: the blocks and panels a reader sees as one thing.
function getBlocks(root) {
  return [...root.querySelectorAll("section")].filter((section) => !section.querySelector("section"));
}

function getTitle(block) {
  return (block.querySelector("h2, h3") || block.querySelector(".eyebrow"))?.textContent.trim() || "";
}

/** render replaces what is in root. Sections are recognized by their title, opened lists by their order. */
export function redrawInPlace(root, render) {
  const open = [...root.querySelectorAll("details")].map((list) => list.open);
  const middle = window.innerHeight / 2;
  const reading = getBlocks(root).find((block) => block.getBoundingClientRect().bottom > middle);
  const title = reading && getTitle(reading);
  const top = reading?.getBoundingClientRect().top;

  render();

  root.querySelectorAll("details").forEach((list, index) => {
    list.open = list.open || Boolean(open[index]);
  });
  // Not there any more: it was the note that the details are missing, and they are now in its place.
  const same = title && getBlocks(root).find((block) => getTitle(block) === title);
  if (same) {
    window.scrollBy({ top: same.getBoundingClientRect().top - top, behavior: "instant" });
  }
}
