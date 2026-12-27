// The buttons that move the night on stay in one place, so the second tap of a double tap would land on
// whatever the first one has just drawn there: it would confirm the next step unseen, pick a seat, or end
// the night that has only begun. Such a tap is dropped; one meant for the new screen comes later than this.
const SETTLE_MS = 350;

const BACK_BUTTON = '.story-guide-actions [data-notes-action="guide-jump"]';

let changedAt = -Infinity;
let changedByBack = false;

/** The guide or the phase has just been drawn anew under the finger that tapped `button`. */
export function markScreenChange(button) {
  changedAt = performance.now();
  changedByBack = Boolean(button?.matches?.(BACK_BUTTON));
}

export function isScreenSettling() {
  return performance.now() - changedAt < SETTLE_MS;
}

/** Going back several steps in quick taps loses nothing, so 上一步 after 上一步 always counts. */
export function isRepeatedTap(button) {
  return isScreenSettling()
    && Boolean(button.closest?.("[data-guide], .story-phase-bar, .story-dock"))
    && !(changedByBack && button.matches?.(BACK_BUTTON));
}
