import { chartNames } from "./game-chart-storage.mjs";
import { createLiveChartStorage, matchesEtag } from "./chart-r2-storage.mjs";
import { createHash, timingSafeEqual } from "node:crypto";
import { listSettledMatches } from "./season-insights.mjs";

const metricKeys = [
  "k", "d", "a", "cs", "gold", "gpm", "goldShare", "rating", "dmgRaw",
  "tankRaw", "dmgPct", "tankPct", "kp", "dmgPerGold", "dmgWan",
];

function stored(value) {
  return (typeof value === "number" && Number.isFinite(value))
    || (typeof value === "string" && value.trim()) ? String(value) : null;
}

function gamePayload(game, series, includePlayers) {
  const rows = Array.isArray(game.rows) ? game.rows : [];
  function side(id, score, damage, playerKey, laneKey) {
    const team = series.teams?.find(team => String(team.id) === String(id));
    return {
      teamId: stored(id), teamName: stored(team?.name), score: stored(score),
      totalDamageWan: stored(damage),
      ...(includePlayers && { players: rows.map((row, index) => {
        const player = row?.[playerKey];
        return {
          slot: index + 1, name: stored(player?.name), hero: stored(player?.hero),
          lane: stored(row?.[laneKey]),
          metrics: Object.fromEntries(metricKeys.map(key => [key, stored(player?.[key])])),
        };
      }) }),
    };
  }
  return {
    id: String(game.id), seriesId: String(series.id), matchKey: stored(game.matchKey),
    label: stored(game.label), date: stored(game.date), duration: stored(game.duration),
    winner: game.result === "win" ? "blue" : game.result === "lose" ? "red" : null,
    blue: side(game.ourId, game.ourScore, game.dmgBlue, "our", "pos"),
    red: side(game.oppId, game.oppScore, game.dmgRed, "opp", "posOpp"),
  };
}

export function createMatchReadApi({ keyHashes, readData, sendJson, chartStorage, sendPng, sendImage, sendNotModified }) {
  const keys = (keyHashes || "").split(",").map(value => value.trim())
    .filter(value => /^[0-9a-f]{64}$/i.test(value)).map(value => Buffer.from(value, "hex"));

  return async function handle(req, res, url) {
    const match = /^\/api\/v[12]\/series(?:\/([^/]+)\/(matches|games(?:\/([^/]+)(\/charts(?:\/([a-z]+)\.(png|webp))?)?)?))?$/.exec(url.pathname);
    if (!match) return false;
    const reply = (status, payload) => {
      sendJson(res, payload, status);
      return true;
    };
    if (!keys.length) return reply(503, {error: "api_unavailable"});
    const token = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || "")?.[1];
    const digest = token && createHash("sha256").update(token).digest();
    if (!digest || !keys.some(key => timingSafeEqual(digest, key))) {
      res.setHeader("WWW-Authenticate", "Bearer");
      return reply(401, {error: "invalid_api_key"});
    }
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return reply(405, {error: "method_not_allowed"});
    }

    let seriesId, gameId;
    try {
      seriesId = match[1] && decodeURIComponent(match[1]);
      gameId = match[3] && decodeURIComponent(match[3]);
    } catch {
      return reply(400, {error: "invalid_id"});
    }
    const seriesList = ((await readData("library", {}))?.series || []).filter(item => stored(item?.id));
    if (!seriesId) {
      return reply(200, {series: seriesList.map(item => ({id: String(item.id), name: stored(item.name)}))});
    }
    const series = seriesList.find(item => String(item.id) === seriesId);
    if (!series) return reply(404, {error: "series_not_found"});
    const bySeries = (await readData("matches", {}))?.games || {};
    const games = (Object.hasOwn(bySeries, seriesId) && Array.isArray(bySeries[seriesId]) ? bySeries[seriesId] : [])
      .filter(game => stored(game?.id));
    if (match[2] === "matches") {
      const brackets = await readData("bracket", {});
      const matchKey = url.searchParams.get("matchKey");
      const matches = listSettledMatches(brackets?.[seriesId] || {}, games, series);
      return reply(200, { matches: matches.filter(item => matchKey === null || item.matchKey === matchKey) });
    }
    if (gameId) {
      const game = games.find(item => String(item.id) === gameId);
      if (!game) return reply(404, {error: "game_not_found"});
      if (match[4]) {
        const adapter = chartStorage?.index && chartStorage?.image
          ? chartStorage : createLiveChartStorage({enabled:false,legacy:chartStorage});
        const conditional = sendNotModified ? req.headers["if-none-match"] : undefined;
        const cache = (etag, mime) => {
          if (etag) res.setHeader("ETag",etag);
          res.setHeader("Cache-Control","private, no-cache, max-age=0, must-revalidate");
          res.setHeader("Vary","Authorization");
          res.setHeader("X-Content-Type-Options","nosniff");
          if(mime)res.setHeader("Content-Type",mime);
        };
        try {
          if (!match[5]) {
            const index=await adapter.index(seriesId,gameId);
            if(!index)return reply(200,{publishedAt:null,charts:[]});
            cache(index.etag);
            if(matchesEtag(conditional,index.etag)) { sendNotModified(res); return true; }
            const charts=index.charts.map(({name,png,webp})=>({
              name, url:url.pathname+"/"+name+".png", sha256:png.sha256, bytes:png.bytes,
              revision:png.revision, etag:png.etag, contentType:"image/png",
              variants:[{...png,url:url.pathname+"/"+name+".png"},...(webp?[{...webp,url:url.pathname+"/"+name+".webp"}]:[])]
            }));
            return reply(200,{manifestVersion:index.manifestVersion,revision:index.revision,
              publishedAt:index.publishedAt,source:index.source,charts});
          }
          if (!chartNames.includes(match[5])) return reply(404,{error:"chart_not_found"});
          if(match[6]==="webp" && !sendImage)return reply(404,{error:"chart_not_found"});
          const result=await adapter.image(seriesId,gameId,match[5],match[6],{ifNoneMatch:conditional});
          if(!result)return reply(404,{error:"chart_not_found"});
          cache(result.etag,result.contentType);
          if(result.notModified){sendNotModified(res);return true;}
          if(sendImage)sendImage(res,result.body,result.contentType);
          else sendPng(res,result.body);
          return true;
        } catch(error) { return error.status===429?reply(429,{error:'chart_quota_exhausted'}):reply(503,{error:"chart_storage_unavailable"}); }
      }
      return reply(200, {game: {...gamePayload(game, series, true), chartsUrl: url.pathname + "/charts"}});
    }

    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || !Number.isSafeInteger(offset) || offset < 0) return reply(400, {error: "invalid_pagination"});
    const matchKey = url.searchParams.get("matchKey");
    const filtered = matchKey === null ? games : games.filter(game => String(game.matchKey ?? "") === matchKey);
    return reply(200, {
      games: filtered.slice(offset, offset + limit).map(game => gamePayload(game, series, false)),
      total: filtered.length, limit, offset,
      nextOffset: offset + limit < filtered.length ? offset + limit : null,
    });
  };
}
