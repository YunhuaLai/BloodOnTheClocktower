// Clear the generator's "needs review" flags (needsReview, reviewReason) from roles whose abilityData has
// since been hand-reviewed, the way the first review batch left its roles.
//
//   node scripts/sync-review-flags.js           dry run: lists the roles it would change
//   node scripts/sync-review-flags.js --write   write roles/*.yaml
//
// Only roles with abilitySemantics.reviewStatus: reviewed, a complete review record, a source hash, and
// role text unchanged since that hash are cleared. A reviewed role whose text changed after review keeps
// its flag (the import sets it on purpose) and is listed for a re-review instead. Nothing but the two
// flag keys is changed.

const { ROLES_DIR, readYamlCollection, relativeToRoot, writeYamlFile } = require("./lib/library-io");
const { hasReviewedSourceDrift, isReviewedAbilityData } = require("./lib/ability-review");

const FLAG_KEYS = ["needsReview", "reviewReason"];

function hasCompleteReviewRecord(abilityData) {
  const review = abilityData?.abilitySemantics?.review;
  return Boolean(
    review &&
      typeof review === "object" &&
      String(review.reviewer || "").trim() &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(review.reviewedAt || "")),
  );
}

/**
 * What to do with one role: "clear" (stale flag on a reviewed role), "keep" (reviewed but the flag may be
 * real; reason says why) or null (nothing to do).
 */
function planReviewFlag(role) {
  const abilityData = role?.abilityData;
  if (!abilityData || !isReviewedAbilityData(abilityData) || !abilityData.needsReview) {
    return null;
  }
  if (!hasCompleteReviewRecord(abilityData)) {
    return { action: "keep", reason: "no complete abilitySemantics.review record" };
  }
  if (!abilityData.sourceAbility?.sourceHash) {
    return { action: "keep", reason: "no sourceAbility.sourceHash to compare the role text with" };
  }
  if (hasReviewedSourceDrift(abilityData, role)) {
    return { action: "keep", reason: "role text changed after review; re-review it" };
  }
  return { action: "clear", reason: String(abilityData.reviewReason || "") };
}

function clearReviewFlags(abilityData) {
  FLAG_KEYS.forEach((key) => {
    delete abilityData[key];
  });
}

function main() {
  const write = process.argv.includes("--write");
  const cleared = [];
  const kept = [];

  readYamlCollection(ROLES_DIR).forEach((entry) => {
    const role = entry.data;
    const plan = planReviewFlag(role);
    if (!plan) {
      return;
    }
    const line = `${role.id} ${role.name}`;
    if (plan.action === "keep") {
      kept.push(`${line}: ${plan.reason} (${relativeToRoot(entry.filePath)})`);
      return;
    }
    cleared.push(`${line}${plan.reason ? ` — was: ${plan.reason}` : ""}`);
    if (write) {
      clearReviewFlags(role.abilityData);
      writeYamlFile(entry.filePath, role);
    }
  });

  console.log(`${write ? "Cleared" : "Would clear"} stale needsReview on ${cleared.length} reviewed role(s).`);
  cleared.forEach((line) => console.log(`  ${line}`));
  if (kept.length) {
    console.log(`Kept needsReview on ${kept.length} reviewed role(s) that need a person:`);
    kept.forEach((line) => console.log(`  ${line}`));
  }
  if (!write && cleared.length) {
    console.log("Run with --write (npm run review-flags:sync) to apply.");
  }
}

if (require.main === module) {
  main();
}

module.exports = { clearReviewFlags, planReviewFlag };
