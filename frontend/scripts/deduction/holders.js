// Who holds the good characters that explanations need (a Sweetheart nobody claims made 4 drunk). Seats are
// bits of a number: there are at most 20.

const seatMask = (seats) => seats.reduce((mask, seat) => mask | (1 << Number(seat)), 0);
const lowestSeat = (mask) => 31 - Math.clz32(mask & -mask);

function countSeats(mask) {
  let count = 0;
  for (let left = mask; left; left &= left - 1) {
    count += 1;
  }
  return count;
}

/**
 * A different player for each character, with as few unexpected lies about who they are as possible.
 * characters: [{ holders, liars, outsider }], the seats that may hold it and those that claim something else.
 * expected: how many outsiders seem to claim something else anyway (constraints.js).
 * Returns { seats, lies }: the seats in the same order and the number of unexpected lies; null when there
 * are not enough players.
 */
function assignHolders(characters, expected = 0) {
  const honest = characters.map(({ holders, liars }) => holders & ~liars);
  // No choice of players does better than this.
  const fewest = Math.max(
    0,
    honest.filter((mask) => !mask).length - expected,
    characters.length - countSeats(honest.reduce((all, mask) => all | mask, 0)) - expected,
  );
  // Those with the least choice first: a conflict shows at once.
  const order = characters
    .map((character, index) => index)
    .sort((left, right) => countSeats(characters[left].holders) - countSeats(characters[right].holders));
  const seats = [];
  let best = null;

  const place = (position, used, lies, outsiders) => {
    if (best && (best.lies === fewest || lies >= best.lies)) {
      return;
    }
    if (position === order.length) {
      best = { seats: [...seats], lies };
      return;
    }

    const index = order[position];
    const choose = (mask, nextLies, nextOutsiders) => {
      for (let left = mask & ~used; left; left &= left - 1) {
        seats[index] = lowestSeat(left);
        place(position + 1, used | (1 << seats[index]), nextLies, nextOutsiders);
      }
    };
    const { holders, liars, outsider } = characters[index];
    const isExpected = outsider && outsiders < expected;
    choose(honest[index], lies, outsiders);
    choose(holders & liars, isExpected ? lies : lies + 1, isExpected ? outsiders + 1 : outsiders);
  };
  place(0, 0, 0, 0);
  return best;
}

export { assignHolders, countSeats, lowestSeat, seatMask };
