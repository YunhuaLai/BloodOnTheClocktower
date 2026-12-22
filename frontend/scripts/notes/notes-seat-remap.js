// Seat numbers are how a game's records point at players: nominations, votes, the executed seat, the
// day's ability records, auto executions, the acquired-ability source and the seat fields of role info.
// When the seats themselves change (a traveller leaves and the travellers after them move up), every
// such reference has to follow, or the records end up pointing at someone else.
//
// seatMap: Map(oldSeat -> newSeat), both as numbers; a newSeat of 0 means the player is gone and the
// reference is dropped. Seats not in the map stay as they are.

const SEAT_FIELD_TYPES = new Set(["seat", "player"]);

function mapSeat(seatMap, value) {
  const text = String(value ?? "").trim();
  const seat = Number.parseInt(text, 10);
  if (!text || !Number.isFinite(seat) || !seatMap.has(seat)) {
    return { value, changed: false, dropped: false };
  }
  const next = seatMap.get(seat);
  return next ? { value: String(next), changed: true, dropped: false } : { value: "", changed: true, dropped: true };
}

function findRole(roles, ...keys) {
  const wanted = keys.map((key) => String(key || "").trim()).filter(Boolean);
  if (!wanted.length) {
    return null;
  }
  return (
    (roles || []).find((role) =>
      wanted.some((key) => [role.id, role.name, role.englishName, role.en].some((value) => value && String(value) === key)),
    ) || null
  );
}

// Keys (and their old aliases) of every seat-type field in the role's ability form.
function getSeatFieldKeys(role) {
  const keys = new Set();
  Object.values(role?.abilityData?.interactionSchema || {}).forEach((section) => {
    (Array.isArray(section?.fields) ? section.fields : []).forEach((field) => {
      if (SEAT_FIELD_TYPES.has(field?.type)) {
        keys.add(field.key);
        (Array.isArray(field.aliases) ? field.aliases : []).forEach((alias) => keys.add(alias));
      }
    });
  });
  return keys;
}

function remapEntries(entries, seatKeys, seatMap, count) {
  (Array.isArray(entries) ? entries : []).forEach((entry) => {
    if (!entry || typeof entry !== "object") {
      return;
    }
    seatKeys.forEach((key) => {
      if (!(key in entry)) {
        return;
      }
      const result = mapSeat(seatMap, entry[key]);
      if (result.changed) {
        entry[key] = result.value;
        count(result.dropped);
      }
    });
  });
}

// Every stored role-info shape: v3 phase records, v2 target/result rows, the legacy entries list.
function remapRoleInfo(roleInfo, seatKeys, seatMap, count) {
  if (!roleInfo || !seatKeys.size) {
    return;
  }
  (Array.isArray(roleInfo.records) ? roleInfo.records : []).forEach((record) => {
    remapEntries(record?.targetEntries, seatKeys, seatMap, count);
    remapEntries(record?.resultEntries, seatKeys, seatMap, count);
  });
  remapEntries(roleInfo.targetEntries, seatKeys, seatMap, count);
  remapEntries(roleInfo.resultEntries, seatKeys, seatMap, count);
  remapEntries(roleInfo.entries, seatKeys, seatMap, count);
}

/**
 * Applies seatMap to every seat reference in the game, in place (the players' own seat numbers are the
 * caller's job). resolveRole(name) finds an acquired ability's role the way the app does.
 * Returns how many references moved and how many were dropped.
 */
export function remapGameSeats(game, seatMap, { roles = [], resolveRole = null } = {}) {
  const stats = { moved: 0, dropped: 0 };
  if (!game || !seatMap?.size) {
    return stats;
  }
  const target = game;
  const count = (dropped) => {
    stats[dropped ? "dropped" : "moved"] += 1;
  };
  const remapField = (holder, key) => {
    const result = mapSeat(seatMap, holder[key]);
    if (result.changed) {
      holder[key] = result.value;
      count(result.dropped);
    }
  };

  (target.dayRecords || []).forEach((record) => {
    (record.nominations || []).forEach((nomination) => {
      remapField(nomination, "nominatorSeat");
      remapField(nomination, "nomineeSeat");
      const voters = [];
      (nomination.voterSeats || []).forEach((seat) => {
        const result = mapSeat(seatMap, seat);
        if (result.changed) {
          count(result.dropped);
        }
        if (!result.dropped) {
          voters.push(String(result.value));
        }
      });
      nomination.voterSeats = [...new Set(voters)].sort((left, right) => Number(left) - Number(right));
    });
    if (record.executionOverride && record.executionOverride !== "none") {
      const result = mapSeat(seatMap, record.executionOverride);
      if (result.changed) {
        // The execution was set by hand on the player who left: keep it "nobody", not "work it out".
        record.executionOverride = result.dropped ? "none" : result.value;
        count(result.dropped);
      }
    }
    record.abilityRecords = (record.abilityRecords || []).filter((item) => {
      const result = mapSeat(seatMap, item.seat);
      if (result.changed) {
        count(result.dropped);
        item.seat = result.value;
      }
      return !result.dropped;
    });
  });

  // The auto executions are worked out again by syncAutoExecutionStatuses; they only need to keep
  // pointing at the same players so that sync can undo them correctly.
  const remapAppliedEntries = (entries) =>
    (entries || []).filter((entry) => {
      const result = mapSeat(seatMap, entry.seat);
      if (result.changed) {
        entry.seat = result.value;
      }
      return !result.dropped;
    });
  target.autoExecutionApplied = remapAppliedEntries(target.autoExecutionApplied);
  // The same for the exiles (game.autoExileApplied), which the same sync works out again.
  target.autoExileApplied = remapAppliedEntries(target.autoExileApplied);

  (target.players || []).forEach((player) => {
    // Without a stored roleId (older role info), the storyteller view writes the true role's form and
    // the player view the claimed one.
    const [first, second] = target.mode === "storyteller" ? [player.trueRole, player.claim] : [player.claim, player.trueRole];
    const ownRole = findRole(roles, player.roleInfo?.roleId) || findRole(roles, first) || findRole(roles, second);
    remapRoleInfo(player.roleInfo, getSeatFieldKeys(ownRole), seatMap, count);
    remapRoleInfo(player.overlayRoleInfo, getSeatFieldKeys(findRole(roles, player.overlayRoleInfo?.roleId)), seatMap, count);
    (player.claimHistory || []).forEach(claim => {
      const role = findRole(roles,claim.roleInfo?.roleId) || findRole(roles,claim.role);
      remapRoleInfo(claim.roleInfo,getSeatFieldKeys(role),seatMap,count);
    });
    (player.acquiredAbilities || []).forEach((ability) => {
      remapField(ability, "sourceSeat");
      const abilityRole = (resolveRole && resolveRole(ability.role)) || findRole(roles, ability.role);
      const keys = getSeatFieldKeys(abilityRole);
      (ability.records || []).forEach((record) => remapRoleInfo(record.roleInfo, keys, seatMap, count));
    });
  });

  const self = mapSeat(seatMap, target.selfSeat);
  if (self.changed) {
    target.selfSeat = self.dropped ? 1 : Number(self.value);
  }

  return stats;
}
