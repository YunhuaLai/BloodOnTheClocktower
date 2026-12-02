// Re-infer the deduction profile (abilityData.deduction) of every role that is not reviewed.
//
//   node scripts/sync-deduction-profiles.js           dry run: list the roles whose stored profile differs
//   node scripts/sync-deduction-profiles.js --check   same, but exit with code 1 when any role differs (npm run check)
//   node scripts/sync-deduction-profiles.js --write   write roles/*.yaml
//
// Reviewed roles keep their hand-checked deduction, and a hand-written profile (source: manual, not from the
// explicit tables in lib/deduction-profile-inference.js) is kept as written; other roles keep only
// hand-written worldEffects (keepWorldEffects).
const { inferDeductionData, isHandWrittenProfile, keepWorldEffects } = require("./lib/deduction-profile-inference");
const { hasHandReviewedAbilityData } = require("./lib/ability-review");
const {
  ROLES_DIR,
  readYamlCollection,
  writeYamlFile,
} = require("./lib/library-io");

function stable(value) {
  return JSON.stringify(value);
}

/**
 * Re-infer one role's deduction profile.
 * Returns { changed, removed, skipped, abilityData } where abilityData is the embedded data to write.
 * Reviewed roles keep their hand-checked deduction (including a deliberately absent one); a hand-written
 * profile is kept too.
 */
function syncRoleDeduction(role) {
  if (
    hasHandReviewedAbilityData(role.abilityData) ||
    isHandWrittenProfile(role.abilityData?.deduction, { ...role.abilityData, id: role.id })
  ) {
    return { changed: false, removed: false, skipped: true, abilityData: role.abilityData };
  }

  const abilityData = {
    id: role.id,
    englishName: role.englishName,
    name: role.name,
    ...(role.abilityData || {}),
  };
  const nextDeduction = keepWorldEffects(abilityData.deduction, inferDeductionData(abilityData, role));
  const before = stable(abilityData.deduction || null);
  let removed = false;

  if (nextDeduction) {
    abilityData.deduction = nextDeduction;
  } else if (abilityData.deduction) {
    delete abilityData.deduction;
    removed = true;
  }

  const { id, englishName, name, ...embeddedData } = abilityData;
  return {
    changed: stable(abilityData.deduction || null) !== before,
    removed,
    skipped: false,
    abilityData: embeddedData,
  };
}

function main() {
  const write = process.argv.includes("--write");
  const check = !write && process.argv.includes("--check");
  const roleEntries = readYamlCollection(ROLES_DIR);
  const changedIds = [];
  let removed = 0;
  let skipped = 0;

  roleEntries.forEach((entry) => {
    const role = entry.data;
    const result = syncRoleDeduction(role);

    if (result.skipped) {
      skipped += 1;
      return;
    }

    if (result.changed) {
      changedIds.push(role.id);
      if (result.removed) {
        removed += 1;
      }

      if (write) {
        role.abilityData = result.abilityData;
        writeYamlFile(entry.filePath, role);
      }
    }
  });

  console.log(
    `${write ? "Synced" : "Checked"} deduction profiles: ${changedIds.length} role file(s) ${
      write ? "changed" : "would change"
    }, ${removed} stale profile(s) ${write ? "removed" : "would be removed"}, ${skipped} reviewed or hand-written role(s) kept as is.`,
  );

  if (changedIds.length) {
    console.log(`- ${changedIds.slice(0, 30).join(", ")}${changedIds.length > 30 ? ", ..." : ""}`);
  }

  if (!write && changedIds.length) {
    console.log("Run npm run deduction:sync (--write) to update roles/*.yaml abilityData.");
    if (check) {
      process.exitCode = 1;
    }
  }
}

if (require.main === module) {
  main();
}

module.exports = { syncRoleDeduction };
