import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildSeasonInsights, listBracketMatches, listSettledMatches } from "../lib/season-insights.mjs";
import { buildGroupSchedule } from "../lib/group-schedule.mjs";
import { createMatchReadApi } from "../lib/match-read-api.mjs";

const game = (id, matchKey, ourId, oppId, result = "win") => ({id, matchKey, ourId, oppId, result});
for (const bestOf of [3, 5, 7]) {
  const bracket = {draw:[{a:"a", b:"b"}, {a:"c", b:"d"}], bestOf:{"R16-1":bestOf}};
  const need = (bestOf + 1) / 2;
  const wins = Array.from({length:need}, (_, index) => index % 2
    ? game(index + 1, "R16-1", "b", "a", "lose")
    : game(index + 1, "R16-1", "a", "b"));
  const second = Array.from({length:3}, (_, index) => game(index + 100, "R16-2", "c", "d"));
  assert.equal(listSettledMatches(bracket, wins.slice(1))[0].status, "pending");
  const games = [...wins, wins[0], ...second, game(50, "R16-1", "a", "b", "")];
  const [result] = listSettledMatches(bracket, games);
  assert.deepEqual(result.score, [need, 0]);
  assert.equal(result.status, "final");
  assert.equal(result.winnerTeamId, "a");
  const next = listBracketMatches(bracket, [], games).find(match => match.matchKey === "WB1-1");
  assert.deepEqual([next.blueId, next.redId], ["a", "c"]);
  assert.equal(listSettledMatches(bracket, [...games, game(51, "R16-1", "x", "b")])[0].status, "conflict");
  const changed = wins.map(item => ({...item, result:item.result === "win" ? "lose" : "win"}));
  const changedResults = listSettledMatches(bracket, [...changed, ...second, game(52, "WB1-1", "a", "c")]);
  assert.equal(changedResults.find(item => item.matchKey === "WB1-1").status, "conflict");
  const library = {series:[{id:"cup", teams:["a","b","c","d"].map(id => ({id, name:id}))}]};
  const insights = buildSeasonInsights({seriesId:"cup", library, bracket:{cup:bracket}, matches:{games:{cup:games}}});
  assert.deepEqual(insights.settledMatches[0], result);
}
const series = {id:"group-cup", teams:[{id:"a", name:"A", group:"A"}, {id:"b", name:"B", group:"A"}]};
const [{id:groupKey}] = buildGroupSchedule({library:{series:[series]}, seriesId:series.id}).matches;
const groupGames = [game(1, groupKey, "a", "b"), game(2, groupKey, "b", "a", "lose")];
assert.equal(listSettledMatches({}, groupGames, series)[0].status, "pending");
assert.equal(listSettledMatches({groupBestOf:3}, groupGames, series)[0].winnerTeamId, "a");
const records = {
  library:{series:[series]},
  bracket:{[series.id]:{groupBestOf:3}},
  matches:{games:{[series.id]:groupGames}},
};
const reply = {};
const api = createMatchReadApi({
  keyHashes:createHash("sha256").update("fixture").digest("hex"),
  readData:async (key, fallback) => records[key] || fallback,
  sendJson:(_, body, status) => Object.assign(reply, {body, status}),
});
await api({method:"GET", headers:{authorization:"Bearer fixture"}}, {},
  new URL("https://example.test/api/v1/series/group-cup/matches?" + new URLSearchParams({matchKey:groupKey})));
assert.equal(reply.status, 200);
assert.deepEqual(reply.body.matches, [listSettledMatches(records.bracket[series.id], groupGames, series)[0]]);
console.log("test-match-settlement: ok");
