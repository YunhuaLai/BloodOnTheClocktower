// Who holds the good characters an explanation needs: a different player each, with as few unexpected lies
// as possible (holders.js).
import test from "node:test";
import assert from "node:assert/strict";
import { assignHolders, countSeats, lowestSeat, seatMask } from "../frontend/scripts/deduction/holders.js";

const has = (mask, seat) => Boolean(mask & (1 << seat));

test("座位集合", () => {
  assert.equal(seatMask([1, "3", 20]), (1 << 1) | (1 << 3) | (1 << 20));
  assert.equal(countSeats(seatMask([1, 3, 20])), 3);
  assert.equal(countSeats(0), 0);
  assert.equal(lowestSeat(seatMask([7, 3, 20])), 3);
});

// Every way to choose the seats.
function byHand(characters, expected) {
  let fewest = Infinity;
  const give = (position, used, townsfolk, outsiders) => {
    if (position === characters.length) {
      fewest = Math.min(fewest, townsfolk + Math.max(0, outsiders - expected));
      return;
    }
    const { holders, liars, outsider } = characters[position];
    for (let seat = 1; seat <= 6; seat += 1) {
      if (has(holders, seat) && !used.includes(seat)) {
        const lies = has(liars, seat) ? 1 : 0;
        give(position + 1, [...used, seat], townsfolk + (outsider ? 0 : lies), outsiders + (outsider ? lies : 0));
      }
    }
  };
  give(0, [], 0, 0);
  return fewest;
}

test("与穷举一致：每人只能是一个角色，意外的隐瞒最少", () => {
  let state = 7;
  const random = (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % limit;
  };
  const answers = new Set();
  for (let round = 0; round < 4000; round += 1) {
    const claimed = random(64) << 1;
    const characters = Array.from({ length: random(5) }, () => ({
      holders: (random(3) ? random(64) & random(64) : random(64)) << 1,
      liars: random(4) ? claimed : 0,
      outsider: random(2) === 0,
    }));
    const expected = random(3);
    const found = assignHolders(characters, expected);
    const fewest = byHand(characters, expected);
    assert.equal(found?.lies ?? Infinity, fewest, `round ${round}`);
    answers.add(fewest);
    if (found) {
      assert.equal(new Set(found.seats).size, characters.length, `round ${round}`);
      assert.ok(found.seats.every((seat, index) => has(characters[index].holders, seat)), `round ${round}`);
    }
  }
  assert.ok(answers.has(Infinity) && answers.has(0) && answers.has(2), [...answers].join());
});
