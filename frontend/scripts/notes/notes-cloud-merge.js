// 云同步的合并规则（纯函数，不碰网络和存储）。
//
// 每个对局按 id 单独合并，比较对局在客户端的 updatedAt：
// - 两边都有：较新的一方胜出（一样新就不动）。
// - 只有本地：上传。
// - 只有云端：如果上次同步后本地删掉了它（syncedVersions 里有它，而云端没有再改过），上传删除；
//   否则下载。
// - 云端是删除墓碑：本地在删除之后又改过就上传（恢复），否则本地也删掉。
//
// syncedVersions：{ [gameId]: 上次同步时两边一致的 updatedAt }，用来分辨"本地删除"和"别的设备新建"。
//
// 版本闸门：云端行的 schema_version 高于本客户端认识的格式（supportedVersion）时，这一局两边都不动——
// 不下载、不上传、不当成本地已删除去写墓碑，列在 skipped 里；调用方保留它的同步基线。没有
// schema_version 的行（加列之前的数据）视为当前或更低的格式，照常同步。blockedIds 是调用方另外要跳过的局
// （本机读不出来的、云端元数据不完整的）。

export function toTime(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : 0;
}

/** The row was written in a format newer than `supportedVersion` (or one that is not a version at all). */
export function isNewerFormatRow(row, supportedVersion) {
  const version = row?.schema_version;
  if (version === undefined || version === null) {
    return false;
  }
  return !(Number.isSafeInteger(version) && version >= 1 && version <= supportedVersion);
}

export function getGameVersion(game) {
  const time = toTime(game?.updatedAt) || toTime(game?.createdAt);
  return time ? new Date(time).toISOString() : new Date(0).toISOString();
}

/**
 * @param {object} input
 * @param {object[]} input.localGames  本地对局
 * @param {{game_id: string, deleted: boolean, client_updated_at: string}[]} input.remoteRows 云端行（不含 data）
 * @param {Record<string, string>} input.syncedVersions
 * @param {string} input.now 现在（ISO），用作本地删除的时间
 * @param {number} [input.supportedVersion] 本客户端认识的最高格式；不给就不检查
 * @param {Iterable<string>} [input.blockedIds] 另外要跳过的对局 id
 * @returns {{ pull: string[], push: string[], pushDeletes: {game_id: string, client_updated_at: string}[],
 *   removeLocal: string[], inSync: Record<string, string>, skipped: string[] }}
 *   pull / push / removeLocal / skipped 是对局 id；inSync 是不需要任何动作、两边已一致的对局及其版本。
 */
export function planCloudSync({ localGames, remoteRows, syncedVersions = {}, now, supportedVersion, blockedIds = [] }) {
  const skipped = new Set(blockedIds);
  if (supportedVersion !== undefined) {
    (remoteRows || []).forEach((row) => {
      if (row && typeof row.game_id === "string" && isNewerFormatRow(row, supportedVersion)) {
        skipped.add(row.game_id);
      }
    });
  }

  const local = new Map();
  (localGames || []).forEach((game) => {
    if (game && typeof game.id === "string" && game.id && !skipped.has(game.id)) {
      local.set(game.id, game);
    }
  });
  const remote = new Map();
  (remoteRows || []).forEach((row) => {
    if (row && typeof row.game_id === "string" && row.game_id && !skipped.has(row.game_id)) {
      remote.set(row.game_id, row);
    }
  });

  const plan = { pull: [], push: [], pushDeletes: [], removeLocal: [], inSync: {}, skipped: [...skipped].sort() };

  local.forEach((game, id) => {
    const localTime = toTime(getGameVersion(game));
    const row = remote.get(id);
    if (!row) {
      plan.push.push(id);
      return;
    }

    const remoteTime = toTime(row.client_updated_at);
    if (row.deleted) {
      if (localTime > remoteTime) {
        plan.push.push(id);
      } else {
        plan.removeLocal.push(id);
      }
      return;
    }

    if (remoteTime > localTime) {
      plan.pull.push(id);
    } else if (localTime > remoteTime) {
      plan.push.push(id);
    } else {
      plan.inSync[id] = getGameVersion(game);
    }
  });

  remote.forEach((row, id) => {
    if (local.has(id) || row.deleted) {
      return;
    }

    const base = syncedVersions[id];
    if (base && toTime(row.client_updated_at) <= toTime(base)) {
      // Synced here before, gone locally, and unchanged in the cloud since: it was deleted here.
      const deletedAt = new Date(Math.max(toTime(now), toTime(row.client_updated_at) + 1)).toISOString();
      plan.pushDeletes.push({ game_id: id, client_updated_at: deletedAt });
    } else {
      plan.pull.push(id);
    }
  });

  return plan;
}
