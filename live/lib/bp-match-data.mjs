import {unsupportedOaManagedSeries} from "./oa-participation.mjs";
const lanes = ["上单", "打野", "中路", "发育路", "游走"];
const sides = ["blue", "red"];
const id = value => String(value ?? "");
const normalizeLane = lane => lane === "对抗路" ? "上单" : lane;
const names = entries => (entries || []).filter(Boolean);

export function isBpSideSwap(previous, next) {
  return Boolean(previous?.gameId && previous.blueId && previous.redId && previous.blueId !== previous.redId
    && ['seriesId', 'matchKey', 'gameId'].every(key => id(previous[key]) === id(next?.[key]))
    && id(previous.blueId) === id(next.redId) && id(previous.redId) === id(next.blueId));
}

export function swapBpGameSides(game) {
  const swap = pair => pair ? { blue:pair.red, red:pair.blue } : pair;
  game.teamOf = swap(game.teamOf);
  game.laneOrder = swap(game.laneOrder);
  if (!game.cursor && !game.pending?.length && !game.redoStack?.length) return;
  const flip = move => ({ ...move, party: move.party === "blue" ? "red" : "blue" });
  game.steps = game.steps.map(flip);
  game.history = game.history.map(flip);
  game.redoStack = game.redoStack.map(flip);
}

export function bpLaneAssignments(bp) {
  return Object.fromEntries(sides.map(side => {
    const heroes = names(bp.picks?.[side]).concat(bp.phase === "pick" && bp.activeParty === side
      ? names(bp.pending?.heroes) : []);
    return [side, heroes.map((hero, index) => ({ hero, lane:bp.laneOrder?.[side]?.[index] || lanes[index] }))];
  }));
}

export function changeBpLane(game, bp, { side, hero, lane }) {
  lane = normalizeLane(lane);
  const picks = bpLaneAssignments(bp)[side];
  const index = picks?.findIndex(pick => pick.hero === hero) ?? -1;
  if (index < 0 || !lanes.includes(lane)) throw Object.assign(new Error("请选择已锁定英雄和有效分路"), { code:"bp_invalid_lane" });
  const order = (game.laneOrder?.[side] || lanes).slice();
  const other = order.indexOf(lane);
  [order[index], order[other]] = [order[other], order[index]];
  game.laneOrder = { ...game.laneOrder, [side]:order };
}

function rosterFor(team) {
  const players = team?.players || [];
  return lanes.map((lane, index) => {
    let slot = players.findIndex((name, i) => name && normalizeLane(team.playerLanes?.[i]) === lane);
    if (slot < 0 && !team?.playerLanes?.[index]) slot = index;
    const player = players[slot];
    const name = typeof player === "object" ? id(player?.name) : id(player);
    const playerId = id(team?.playerMeta?.[slot]?.id || player?.id)
      || (name ? id(team.id) + ":" + name.normalize("NFKC").trim().toLowerCase() : "");
    return { lane, name, playerId };
  });
}

export function projectBpMatchData(matches, library, context, bp) {
  const seriesId = id(context?.seriesId), gameId = id(context?.gameId), matchKey = id(context?.matchKey);
  if (!seriesId || !gameId || !matchKey || !bp) return null;
  if (!bp.teamIds && (bp.teams?.blue !== context.blueTeam || bp.teams?.red !== context.redTeam)) return null;
  const [blueId, redId] = [id(bp.teamIds?.blue ?? context.blueId), id(bp.teamIds?.red ?? context.redId)];
  const game = matches?.games?.[seriesId]?.find(record => id(record.id) === gameId);
  if (!game || id(game.matchKey) !== matchKey || !blueId || !redId || blueId === redId
      || ![id(game.ourId), id(game.oppId)].every(key => key === blueId || key === redId)
      || id(game.ourId) === id(game.oppId)) return null;
  const series = library?.series?.find(item => id(item.id) === seriesId);
  if(unsupportedOaManagedSeries(series))return null;
  const assignments = bpLaneAssignments(bp);
  const teams = Object.fromEntries(sides.map((side, index) => {
    const teamId = [blueId, redId][index];
    const roster = rosterFor(series?.teams?.find(team => id(team.id) === teamId));
    const picks = assignments[side].map(({ hero, lane }) => ({ hero, ...roster.find(row => row.lane === lane) }));
    const pendingBans = bp.phase === "ban" && bp.activeParty === side ? names(bp.pending?.heroes) : [];
    return [side, { teamId, picks, bans:names(bp.bans?.[side]).concat(pendingBans) }];
  }));
  const key = seriesId + "::" + gameId;
  const record = { seriesId, gameId, matchKey, finished:bp.finished === true, ...teams };
  if (JSON.stringify(matches.bpGames?.[key]) === JSON.stringify(record)) return matches;
  return { ...matches, bpGames:{ ...matches.bpGames, [key]:record } };
}

export function linkedBpSides(matches, seriesId, game) {
  const record = matches?.bpGames?.[seriesId + "::" + game.id];
  if (!record || record.matchKey !== game.matchKey) return null;
  const ordered = [record.blue, record.red];
  const left = ordered.find(side => side?.teamId === id(game.ourId));
  const right = ordered.find(side => side?.teamId === id(game.oppId));
  return left && right && left !== right ? { left, right, finished:record.finished } : null;
}

/** Previous games in the current series and match, expressed in the current BP sides. */
export function bpUsedHistory(matches, context) {
  const list = matches?.games?.[id(context?.seriesId)];
  const matchKey = id(context?.matchKey);
  const blueId = id(context?.blueId), redId = id(context?.redId);
  if (!Array.isArray(list) || !matchKey || !blueId || !redId || blueId === redId) return [];
  const games = list.filter(game => id(game.matchKey) === matchKey
    && ((id(game.ourId) === blueId && id(game.oppId) === redId)
      || (id(game.ourId) === redId && id(game.oppId) === blueId)));
  const current = games.findIndex(game => id(game.id) === id(context.gameId));
  if (current < 1) return [];
  return games.slice(0, current).flatMap((game, index) => {
    const linked = linkedBpSides(matches, id(context.seriesId), game);
    const heroes = side => linked?.finished
      ? names(linked[side === 'our' ? 'left' : 'right']?.picks?.map(pick => pick.hero))
      : names(game.rows?.map(row => row[side]?.hero));
    const left = heroes('our');
    const right = heroes('opp');
    if (!left.length && !right.length) return [];
    const blueOnLeft = id(game.ourId) === blueId;
    return [{ game: index + 1, blue: (blueOnLeft ? left : right).slice(0, 5), red: (blueOnLeft ? right : left).slice(0, 5) }];
  });
}
