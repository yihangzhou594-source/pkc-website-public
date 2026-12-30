import { readCatalog } from "./data-api.mjs";
import { mergeRemoteDraft, remoteGameSides } from "../lib/remote-match-data.mjs";
import { requestDeepSeekOCR, validateRemoteImages } from "../lib/deepseek-ocr.mjs";

const limit = 48 * 1024 * 1024;
export async function readBoundedJson(request, maxBytes = limit) {
  const reader = request.body?.getReader();
  const chunks = [];
  let total = 0;
  if (!reader) throw new Error("请上传截图");
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw Object.assign(new Error("上传内容超过大小限制"), {status:413});
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel();
    throw error;
  } finally {
    reader.releaseLock();
  }
  return new Response(new Blob(chunks)).json();
}

export async function handleOCR(request, env, remote = false) {
  const cfg = {
    baseUrl:(env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, ""),
    model:env.DEEPSEEK_MODEL || "deepseek-flash",
    apiKey:env.DEEPSEEK_API_KEY,
    maxTokens:Number(env.DEEPSEEK_MAX_TOKENS) || 8000,
  };
  const path = new URL(request.url).pathname;
  if (path === "/api/ai-status" && request.method === "GET") {
    return Response.json({ ok:true, configured:!!cfg.apiKey, model:cfg.model, baseUrl:cfg.baseUrl });
  }
  if (request.method !== "POST") return Response.json({error:"method_not_allowed"}, {status:405});
  if (!cfg.apiKey) return Response.json({error:"ocr_not_configured", message:"未配置 OCR 服务"}, {status:503});
  try {
    const body = await readBoundedJson(request);
    const images = validateRemoteImages(body.images);
    if (!remote) return Response.json({ok:true, ...(await requestDeepSeekOCR(cfg, images, body.hint))});
    const catalog = await readCatalog(env);
    const match = catalog.matches.find(item => item.matchKey === String(body.matchKey || ""));
    const series = catalog.source.library?.series?.find(item => String(item.id) === catalog.seriesId);
    if (!match || !series) return Response.json({error:"match_not_found", message:"找不到目标场次"}, {status:404});
    const games = catalog.source.matches?.games?.[series.id] || [];
    const existingGame = body.gameId ? games.find(game => game.id === body.gameId && game.matchKey === match.matchKey) : null;
    if (body.gameId && !existingGame) return Response.json({error:"game_not_found"}, {status:404});
    const { blueTeam, redTeam } = remoteGameSides({
      blueTeam:series.teams.find(team => String(team.id) === match.blueId),
      redTeam:series.teams.find(team => String(team.id) === match.redId),
      games:games.filter(game => game.matchKey === match.matchKey), existingGame, blueId:body.blueId,
    });
    const hint = [
      "当前场次：" + match.roundLabel,
      "蓝方名单：" + (blueTeam.players || []).join("、"),
      "红方名单：" + (redTeam.players || []).join("、"),
      body.hint,
    ].filter(Boolean).join("\n");
    const out = await requestDeepSeekOCR(cfg, images, hint);
    const draft = mergeRemoteDraft({ocr:out.data, history:Object.values(catalog.source.matches?.games || {}).flat()
      .filter(game => game.id !== existingGame?.id), existingGame, blueTeam, redTeam});
    draft.blueId = String(blueTeam.id);
    return Response.json({
      ok:true, draft, usage:out.usage, imageCount:images.length,
      target:{matchKey:match.matchKey, gameId:existingGame?.id || "", gameLabel:existingGame?.label || match.nextGameLabel},
    });
  } catch (error) {
    const inputError = error.code || error instanceof SyntaxError;
    const status = error.status || (inputError ? 400 : 502);
    return Response.json({error:error.code || "ocr_failed", message:status === 502
      ? "OCR 服务未能完成识别，请重试" : error.message}, {status});
  }
}
