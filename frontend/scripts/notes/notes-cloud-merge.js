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

export function toTime(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : 0;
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
 * @returns {{ pull: string[], push: string[], pushDeletes: {game_id: string, client_updated_at: string}[],
 *   removeLocal: string[], inSync: Record<string, string> }}
 *   pull / push / removeLocal 是对局 id；inSync 是不需要任何动作、两边已一致的对局及其版本。
 */
export function planCloudSync({ localGames, remoteRows, syncedVersions = {}, now }) {
  const local = new Map();
  (localGames || []).forEach((game) => {
    if (game && typeof game.id === "string" && game.id) {
      local.set(game.id, game);
    }
  });
  const remote = new Map();
  (remoteRows || []).forEach((row) => {
    if (row && typeof row.game_id === "string" && row.game_id) {
      remote.set(row.game_id, row);
    }
  });

  const plan = { pull: [], push: [], pushDeletes: [], removeLocal: [], inSync: {} };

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
