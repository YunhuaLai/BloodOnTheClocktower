import { poisonDescriptor } from "./explain-problem.js";
import { hasEvil, initialMinionSeats, viewAt } from "./worlds.js";

export function permits(world, rule) {
  const { kind, seats, value, forbid } = rule;
  const [a,b] = seats;
  const matches = {
    evil: () => hasEvil(world,a),
    demon: () => world.demonSeat === a,
    minion: () => hasEvil(world,a) && world.demonSeat !== a,
    same: () => hasEvil(world,a) === hasEvil(world,b),
    count: () => seats.filter(s => hasEvil(world,s)).length === value,
  }[kind];
  return !matches || matches() !== Boolean(forbid);
}

// Enumerate only the initial minion seats (at most three in standard games).
// Different role bindings remain alternatives for one world, never extra weight.
export function bindings(world, { rules, effects }) {
  const pins = (rules || []).filter(r => r.kind === "role");
  if (!pins.length) return [null];
  const seats = initialMinionSeats(world);
  let choices = [{}];
  for (const seat of seats) {
    choices = choices.flatMap(map => effects.evilRoles.minion.map(role => role.id)
      .filter(id => !map[id]).map(id => ({ ...map, [id]: seat })));
  }
  return choices.filter(map => pins.every(r => (map[r.value] === r.seats[0]) !== Boolean(r.forbid)));
}

// A minion that modifies the setup (Baron) is in play exactly when the setup tried is its own.
export function bindingFitsSetup(binding, setupOption, effects) {
  return !binding || effects.setupModifiers.every(({ role }) =>
    role.type !== "minion" || Boolean(binding[role.id]) === (setupOption?.role.id === role.id));
}

export function constrain(problem, world, context, constraints) {
  problem.binding = constraints.binding;
  problem.blocked = new Set();
  for (const rule of context.rules || []) {
    const seat = rule.seats[0];
    if (!["drunk","poison"].includes(rule.kind)) continue;
    const night = rule.value;
    const afterSuccession = Boolean(world.succession) &&
      viewAt(world,{type:"night",number:night}).demonSeat === world.succession.toSeat;
    const descriptors = rule.kind === "drunk" ? [{ id:"drunk:" + seat, seat, kind:"drunk" }] :
      context.effects.malfunctionSources.map(({ role }) => poisonDescriptor(role, seat,
        {key:"n" + night, label:"第" + night + "夜"}, afterSuccession));
    if (rule.forbid) {
      descriptors.forEach(({ id }) => problem.blocked.add(id));
      continue;
    }
    const info = context.seatInfo.get(seat);
    const valid = rule.kind === "drunk" ? info?.canBeDrunk && !hasEvil(world,seat) : info && !info.sober;
    problem.addItem({ scenario:true, seat:null, need:1,
      candidates:valid ? descriptors.map(item => problem.hypothesis(item)) : [] });
  }
}
