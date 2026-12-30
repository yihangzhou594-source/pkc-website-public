import { bracketTree } from "./season-insights.mjs";

export function teamAvailability(teams, bracket, games) {
  const out = new Set();
  const tree = bracketTree(bracket, games || [], true);
  for (const match of tree.matches.values()) {
    if (match.round.startsWith("wb")) continue;
    const loser = tree.loserOf(match.key);
    if (loser) out.add(loser);
  }
  return teams.map((team) => ({
    ...team,
    eliminatedByResults: out.has(team.id),
    availableForSelection: !team.eliminated && !out.has(team.id),
  }));
}
