// Keeps <head> in step with the page shown. The server only writes it for the address that was opened; after
// that the browser changes pages itself, and "share" menus read the canonical address and the title from here.

import { getHeadTags } from "./page-meta.js";

// The address the site goes by may not be the one it was opened at (a second deployment, a preview). The
// server put it into the preview image, which every page has; the offline copy of the shell has none.
function getSiteOrigin(head) {
  const image = head.querySelector('meta[property="og:image"]')?.content;
  try {
    return new URL(image).origin;
  } catch {
    return window.location.origin;
  }
}

/** meta: see page-meta.js. */
export function setPageMeta(meta) {
  document.title = meta.title;
  const { head } = document;
  if (!head) {
    return;
  }

  getHeadTags(meta, getSiteOrigin(head)).forEach(({ tag, key: [name, keyValue], attribute, value }) => {
    let element = head.querySelector(`${tag}[${name}="${keyValue}"]`);
    if (!value) {
      element?.remove();
      return;
    }
    if (!element) {
      element = document.createElement(tag);
      element.setAttribute(name, keyValue);
      head.append(element);
    }
    element.setAttribute(attribute, value);
  });
}
