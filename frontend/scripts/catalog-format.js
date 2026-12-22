// Reads the catalog payloads into plain rows. Pure functions: no fetching, no global state.
//
// /api/catalog and /api/details send each collection as columns (backend/data/catalog-payloads.js, which
// also describes the format); /api/bootstrap and /api/encyclopedia, which older versions of the page load
// and which may still sit in this browser's cache, send plain arrays. readCollections takes either.
//
// Rows that had the same value in a column share one object, so treat catalog data as read-only.

const SCRIPT_ROLE_LISTS = ["roleIds", "travellerIds", "fabledIds", "tokenIds"];

// "abilityData.tags" is the key tags inside the row's abilityData object.
function columnWriter(key) {
  const dot = key.indexOf(".");
  if (dot === -1) {
    return (row, value) => {
      row[key] = value;
    };
  }
  const outer = key.slice(0, dot);
  const inner = key.slice(dot + 1);
  return (row, value) => {
    if (!row[outer]) {
      row[outer] = {};
    }
    row[outer][inner] = value;
  };
}

// Writes every column into the row at the same position (rows[index] may be missing: that one is skipped).
function writeColumns(columns, rows) {
  Object.entries(columns).forEach(([key, column]) => {
    const write = columnWriter(key);
    const plain = Array.isArray(column);
    rows.forEach((row, index) => {
      const at = plain ? index : column.rows[index];
      if (row && at >= 0) {
        write(row, plain ? column[at] : column.values[at]);
      }
    });
  });
}

function readTable(table) {
  if (Array.isArray(table)) {
    return table;
  }
  if (!table?.columns) {
    return [];
  }
  const rows = Array.from({ length: table.count }, () => ({}));
  writeColumns(table.columns, rows);
  return rows;
}

// Which scripts a role is in follows from the scripts' role lists, so /api/catalog leaves it out. Same order
// as the server works it out in (backend/data/catalog.js, augmentEncyclopedia).
function addScriptIds(roles, scripts) {
  const scriptIdsByRole = new Map(roles.map((role) => [role.id, []]));
  scripts.forEach((script) => {
    SCRIPT_ROLE_LISTS.forEach((key) => {
      (script[key] || []).forEach((roleId) => scriptIdsByRole.get(roleId)?.push(script.id));
    });
  });
  roles.forEach((role) => {
    if (!role.scriptIds) {
      role.scriptIds = scriptIdsByRole.get(role.id);
      role.scriptId = role.scriptIds[0] || "";
    }
  });
}

/** { rules, scripts, roles, jinxes, terms } as arrays of rows, from any of the catalog endpoints. */
export function readCollections(data) {
  const collections = {
    rules: data?.rules || [],
    scripts: readTable(data?.scripts),
    roles: readTable(data?.roles),
    jinxes: readTable(data?.jinxes),
    terms: readTable(data?.terms),
  };
  addScriptIds(collections.roles, collections.scripts);
  return collections;
}

function addTable(rows, table) {
  if (Array.isArray(table?.columns?.id)) {
    const { id: ids, ...columns } = table.columns;
    const rowById = new Map(rows.map((row) => [row.id, row]));
    writeColumns(columns, ids.map((id) => rowById.get(id)));
  }
  return [...rows];
}

/**
 * The full catalog: collections completed with the payload of /api/details, matched by id. The rows
 * themselves are filled in; the arrays are new ones, so that anything cached per array is worked out again.
 */
export function addDetails(collections, details) {
  return {
    ...collections,
    scripts: addTable(collections.scripts, details?.scripts),
    roles: addTable(collections.roles, details?.roles),
    terms: addTable(collections.terms, details?.terms),
  };
}
