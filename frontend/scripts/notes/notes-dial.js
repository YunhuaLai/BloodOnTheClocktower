/**
 * The clock face the seats stand around: 创建对局, the player's 圆桌, the shares of 推理. styles/notes/dial.css does the rest.
 *
 *   <div class="notes-dial" data-seat-count="9">
 *     ${renderDialFace(angle of the hand)}
 *     <div class="notes-dial-centre">…</div>
 *     <button class="notes-dial-seat" data-seat-angle="${getSeatAngle(0, 9)}">…</button> …
 *   </div>
 */

const point = (angle, radius) => {
  const turn = (angle * Math.PI) / 180;
  return `${(Math.cos(turn) * radius).toFixed(1)} ${(Math.sin(turn) * radius).toFixed(1)}`;
};
const ticks = (isHour, inner) =>
  Array.from({ length: 60 }, (_, minute) => minute)
    .filter((minute) => (minute % 5 === 0) === isHour)
    .map((minute) => `M${point(minute * 6, 99.5)}L${point(minute * 6, inner)}`)
    .join("");
const FACE = `<path class="notes-dial-minutes" d="${ticks(false, 97.2)}"/><path class="notes-dial-hours" d="${ticks(true, 94.8)}"/>`;

/** Where the seat at this place of the circle stands: the first at the top, then clockwise. 0 is three o'clock, as in CSS. */
export const getSeatAngle = (index, count) => (360 / Math.max(count, 1)) * index - 90;

/** The ticks, and a hand to the seat at `handAngle` (null: none). */
export function renderDialFace(handAngle = null) {
  const hand = handAngle === null ? "" : `<path class="notes-dial-hand" d="M0 0L${point(handAngle, 61)}"/>`;
  return `<svg class="notes-dial-face" viewBox="-100 -100 200 200" aria-hidden="true">${FACE}${hand}</svg>`;
}

/**
 * The CSP (style-src 'self') blocks style="" attributes, so seats get their place through the CSSOM instead.
 * --seat-x and --seat-y are the same angle as a direction from the middle, for what hangs on a seat's inner side.
 * --dial-seat-share is how far apart two neighbours stand, as a part of the circle's diameter: the seats' size follows from it.
 */
export function applySeatAngles(root) {
  root?.querySelectorAll?.("[data-seat-angle]").forEach((element) => {
    const angle = Number(element.dataset.seatAngle) || 0;
    element.style.setProperty("--seat-angle", `${angle}deg`);
    element.style.setProperty("--seat-x", Math.cos((angle * Math.PI) / 180).toFixed(4));
    element.style.setProperty("--seat-y", Math.sin((angle * Math.PI) / 180).toFixed(4));
  });
  root?.querySelectorAll?.("[data-seat-count]").forEach((element) => {
    const count = Math.max(Number(element.dataset.seatCount) || 0, 3);
    element.style.setProperty("--dial-seat-share", Math.sin(Math.PI / count).toFixed(4));
  });
}
