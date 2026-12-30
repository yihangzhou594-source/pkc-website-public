import { readRecord, writeRecord, assertUnsupportedManagedUnchanged } from "./data-api.mjs";
import { aggregateHeroStats, addManualGame, normalizeHeroStats, toCSV } from "../lib/hero-stats.mjs";
import { applyMatchBans, buildHeroStatsWithMatchData, listMatchGamesForHeroStats } from "../lib/hero-stats-sync.mjs";
import { buildGroupSchedule } from "../lib/group-schedule.mjs";
import { buildSeasonInsights } from "../lib/season-insights.mjs";
import {unsupportedOaManagedSeries} from "../lib/oa-participation.mjs";

const reply = (data, status = 200) => Response.json(data, {status, headers:{"Cache-Control":"no-store"}});

export async function handleAnalytics(request, env, actor) {
  const { pathname, searchParams:q } = new URL(request.url);
  if (!/^\/api\/(hero-stats(?:\/|$)|season\/insights$)/.test(pathname)) return null;
  const post = request.method === "POST";
  if (request.method !== "GET" && !post) return reply({error:"method_not_allowed"}, 405);
  try {
    if (!post && pathname === "/api/hero-stats/schedule") {
      const { data: library } = await readRecord(env, "library");
      return reply({ok:true, ...buildGroupSchedule({library, seriesId:q.get("seriesId") || library?.currentId})});
    }
    const [libraryRecord, matchesRecord, manualRecord] = await Promise.all(
      ["library", "matches", "heroStats"].map(key => readRecord(env, key)),
    );
    const library = libraryRecord.data;
    const matches = matchesRecord.data;
    const manual = normalizeHeroStats(manualRecord.data);
    const seriesId = q.get("seriesId") || "";
    const unsupportedIds=new Set((library?.series||[]).filter(unsupportedOaManagedSeries).map(s=>s.id));
    const isLinkedBan=(k,g)=>unsupportedIds.has(g?.seriesId)||[...unsupportedIds].some(id=>k.startsWith(id+'::'));
    const save = data => {
      const next=normalizeHeroStats(data);
      assertUnsupportedManagedUnchanged(library,manual,next,'heroStats');
      // Preserve opaque unsupported linked historical records exactly when an
      // entirely unrelated manual/local update normalizes the rest of the data.
      for(const [k,g] of Object.entries(manualRecord.data?.banGames||{}))if(isLinkedBan(k,g))next.banGames[k]=g;
      const original=(Array.isArray(manualRecord.data?.series)?manualRecord.data.series:[]).filter(g=>unsupportedIds.has(g?.sourceSeriesId));
      let linkedIndex=0;next.series=next.series.map(g=>unsupportedIds.has(g?.sourceSeriesId)?original[linkedIndex++]:g);
      // If normalization cannot represent a historical linked row, no write.
      assertUnsupportedManagedUnchanged(library,manualRecord.data,next,'heroStats');
      return writeRecord(env,"heroStats",next,manualRecord.revision,actor);
    };
    if (post) {
      const body = await request.json();
      if (pathname === "/api/hero-stats/manual") {
        const { data, ...result } = addManualGame(manual, body);
        await save(data);
        return reply({ok:true, ...result});
      }
      if (pathname === "/api/hero-stats/bans") {
        if(unsupportedIds.has(String(body.seriesId)))return reply({error:"unsupported_managed_season"},409);
        const catalog = listMatchGamesForHeroStats({library, matches, manual, seriesId:body.seriesId});
        const game = catalog.games.find(item => item.seriesId === String(body.seriesId) && item.gameId === String(body.gameId));
        if (!game?.countable) return reply({error:"找不到可填写禁用数据的对局"}, game ? 400 : 404);
        const next = applyMatchBans(manual, body, game);
        await save(next);
        return reply({ok:true, bans:next.banGames[game.seriesId + "::" + game.gameId] || null});
      }
      if (pathname === "/api/hero-stats/reset") {
        if (body.confirm !== "清除") return reply({error:"需要确认清除"}, 400);
        await save(body.scope === "bans" ? {...manual, banGames:{}, updatedAt:new Date().toISOString()} : null);
        return reply(body.scope === "bans" ? {ok:true, clearedBans:true} : {ok:true, cleared:true});
      }
      return reply({error:"method_not_allowed"}, 405);
    }
    if (pathname === "/api/season/insights") {
      const [bracket, context] = await Promise.all(["bracket", "context"].map(key => readRecord(env, key)));
      const id = seriesId || context.data?.seriesId || library?.currentId || "";
      if (!library?.series?.some(item => String(item.id) === id)) return reply({error:"series_not_found", seriesId:id}, 404);
      return reply(buildSeasonInsights({
        library, matches, bracket:bracket.data, heroStats:manual, seriesId:id, context:context.data,
        stage:q.get("stage") || "all", leftId:q.get("leftId") || "", rightId:q.get("rightId") || "",
      }));
    }
    if (pathname === "/api/hero-stats/matches") {
      return reply({ok:true, ...listMatchGamesForHeroStats({library, matches, manual, seriesId:seriesId || library?.currentId})});
    }
    const data = buildHeroStatsWithMatchData({library, matches, manual, seriesId});
    if (pathname === "/api/hero-stats/raw") return reply({ok:true, ...data});
    const stats = aggregateHeroStats(data, {
      stage:q.get("stage") || "淘汰赛", group:q.get("group") || "all",
      team:q.get("team") || "all", player:q.get("player") || "all", minPicks:Number(q.get("minPicks") || 0),
    });
    if (pathname === "/api/hero-stats/export.csv") {
      return new Response(toCSV(stats), {headers:{"Content-Type":"text/csv; charset=utf-8",
        "Content-Disposition":'attachment; filename="hero-stats.csv"', "Cache-Control":"no-store"}});
    }
    return pathname === "/api/hero-stats" ? reply({ok:true, ...stats}) : reply({error:"not_found"}, 404);
  } catch (error) {
    return reply({error:error.status ? error.code : error.message}, error.status || (post ? 400 : 502));
  }
}
