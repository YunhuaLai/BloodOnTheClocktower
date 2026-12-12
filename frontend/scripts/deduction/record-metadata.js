const keys = ["occurredPhase", "learnedPhase", "publishedPhase", "visibility", "estimated", "includeInDeduction", "claimId", "createdAt"];
export function recordMetadata(record) {
  return Object.fromEntries(keys.filter(key => record?.[key] !== undefined).map(key => [key, record[key]]));
}
