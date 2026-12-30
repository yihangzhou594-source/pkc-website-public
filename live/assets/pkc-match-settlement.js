"use strict";

globalThis.pkcSettleMatch = function settleMatch({ key, round, bestOf, a, b, games, manualWinner, leftScore, rightScore }) {
  const teamIds = [String(a || ""), String(b || "")];
  const fixtureGames = games.filter(game => game?.matchKey === key);
  const seen = new Map();
  const totals = [0, 0];
  let conflict = fixtureGames.some(game => game.id && ["win", "lose"].includes(game.result))
    && (!a || !b || String(a) === String(b));
  if (a && b && String(a) !== String(b)) for (const game of fixtureGames) {
    if (!game.id || !["win", "lose"].includes(game.result)) continue;
    const sides = [String(game.ourId), String(game.oppId)];
    const winner = sides[game.result === "win" ? 0 : 1];
    if (sides[0] === sides[1] || !sides.every(id => teamIds.includes(id))) {
      conflict = true;
      continue;
    }
    if (seen.has(String(game.id))) {
      if (seen.get(String(game.id)) !== winner) conflict = true;
      continue;
    }
    seen.set(String(game.id), winner);
    totals[teamIds.indexOf(winner)]++;
  }
  const target = [3, 5, 7].includes(bestOf) ? (bestOf + 1) / 2 : Infinity;
  conflict ||= totals.some(total => total > target) || totals.every(total => total >= target);
  const manualSide = ["a", "b"].indexOf(manualWinner);
  const automaticSide = totals.findIndex(total => total === target);
  const side = manualSide >= 0 ? manualSide : automaticSide;
  const winnerTeamId = a && b && String(a) !== String(b) && side >= 0
    && (manualSide >= 0 || !conflict) ? teamIds[side] : null;
  return {
    matchKey:key, round, bestOf, teamIds,
    score:manualSide >= 0 && (leftScore !== null || rightScore !== null)
      ? [leftScore, rightScore] : totals,
    status:winnerTeamId ? "final" : conflict ? "conflict" : "pending",
    winnerTeamId,
  };
};
