// 一局写满的 12 人 8 轮对局：每人每夜一条技能记录，每天 4 次提名，每推进一个阶段留一份快照。
const TIME = Date.UTC(2026, 10, 1, 12);

function playLargeGame({ notes, replay }, { title = "大对局", players = 12, rounds = 8 } = {}) {
  const game = notes.createGameFromSetup({ title, scriptMode: "custom", playerCount: players, mode: "player" });
  let tick = 0;
  const stamp = () => new Date(TIME + (tick += 1000)).toISOString();
  const at = (phaseType, phaseNumber) => ({ phaseType, phaseNumber });
  game.players.forEach((player, index) => {
    player.name = `玩家${index + 1}`;
    player.claim = `角色${index + 1}`;
    player.notes = "第一天说自己是外来者，后来改口，投票很谨慎";
    player.claimHistory = [{
      id: `claim-${index}`, playerId: player.id, role: player.claim, primary: true, occurredPhase: at("day", 1),
      learnedPhase: at("day", 1), publishedPhase: null, visibility: "private", createdAt: stamp(),
    }];
    player.roleInfo = { version: 3, roleId: `r${100 + index}`, records: [] };
  });
  for (let round = 1; round <= rounds; round += 1) {
    if (round > 1) replay.advance(game, at("night", round), null);
    for (const player of game.players) {
      player.roleInfo.records.push({
        id: `fact-${round}-${player.seat}`, ...at("night", round),
        targetEntries: [{ player_1: String(player.seat % players + 1), player_2: String((player.seat + 3) % players + 1) }],
        resultEntries: [{ number: String(round % 3), role: "洗衣妇", note: `第 ${round} 夜的手势` }],
        visibility: "private", occurredPhase: at("night", round), learnedPhase: at("day", round), estimated: false,
      });
    }
    replay.advance(game, at("day", round), null);
    game.dayRecords.push({
      id: `day-${round}`, dayNumber: round, abilityRecords: [], executionOverride: "", executedSurvived: false,
      aliveCount: null, publicRecordSavedAt: stamp(),
      nominations: [1, 2, 3, 4].map((seat) => ({
        id: `nomination-${round}-${seat}`, nominatorSeat: String(seat), nomineeSeat: String(seat + 5),
        voterSeats: ["1", "3", "5", "7", "9", "11"], note: "互相指认", createdAt: stamp(),
      })),
    });
    game.timeline.unshift({
      id: `note-${round}`, type: "info", ...at("day", round), phase: `白天 ${round}`, text: `第 ${round} 天的讨论要点`,
      createdAt: stamp(),
    });
  }
  return game;
}

module.exports = { playLargeGame };
