// 状态, 判断 and 醉/毒 of a seat: the values each goes through, in the order the cycling buttons of the list show them.
//
// 白 (day: died during the day to an ability: Psychopath, Golem, Slayer ...) is not a stored status: it is the
// non-execution dead status with death cause "day", the same record the death editor's 死因 select writes, so saves,
// backups and the deduction need no new value. An exiled traveller (death cause "exile", same dead status) stands on
// that step too.
export const fieldSteps = {
  status: ["alive", "night", "executed", "day", "unclear"],
  alignment: ["unknown", "good", "evil", "suspect"],
  condition: ["unknown", "sober", "poisoned"],
};

/** Which of them a player stands on. */
export function getFieldStep(player, field) {
  if (field === "status" && player.status === "night-dead") {
    return ["day", "exile"].includes(player.death?.cause) ? "day" : "night";
  }
  const value = field === "condition" && player.condition === "drunk" ? "poisoned" : player[field];
  return fieldSteps[field].includes(value) ? value : fieldSteps[field][0];
}

export function getNextStep(player, field) {
  const steps = fieldSteps[field];
  return steps[(steps.indexOf(getFieldStep(player, field)) + 1) % steps.length];
}
