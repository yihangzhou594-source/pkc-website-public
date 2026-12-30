export async function requestDeepSeekOCR(cfg, images, hint) {
  if (!cfg.apiKey) throw new Error("未配置 DeepSeek API Key（数据/ai-config.json 或 DEEPSEEK_API_KEY）");
  const prompt = [
    "你是王者荣耀赛后数据图表 OCR 引擎。",
    "输入通常包含装备页和数据页两张截图；第一张是装备页，第二张是数据页。",
    "只输出一个严格 JSON 对象，不要 Markdown，不要解释。",
    '结构：{"blue":[{"name":"","hero":"","lane":null,"k":0,"d":0,"a":0,"gold":0,"rating":0,"dmgRaw":0,"tankRaw":0,"dmgPct":0,"tankPct":0,"goldShare":0,"kp":0}],"red":[...5个...],"duration":""}',
    "按图片从上到下五行读取；蓝方在左，红方在右。rating 是英雄头像旁的局内评分；duration 是装备页顶部的对局时长，不是手机系统时间。",
    "name 和 hero 按图片文字原样读取，不要把昵称和英雄名互换。",
    "gold 使用装备页的具体经济数字；dmgRaw/tankRaw 使用数据页的 33.7k 这类数值展开成整数；dmgPct/tankPct/goldShare/kp 只输出数字，不带 %。",
    "lane 只根据本局明确分路标识填写上单、打野、中路、发育路、游走；不可把截图行序当成分路，不可仅凭英雄猜分路。无法确定用 null。",
    "不确定的字段用 null，不要编造。",
    hint ? "用户补充：" + hint : "",
  ].filter(Boolean).join("\n");
  const content = [{ type: "text", text: prompt }];
  images.forEach((img, i) => {
    content.push({ type: "text", text: "第 " + (i + 1) + " 张截图" });
    content.push({ type: "image_url", image_url: { url: img } });
  });
  const res = await fetch(cfg.baseUrl + "/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + cfg.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: cfg.model,
      messages: [{ role: "user", content }],
      max_tokens: cfg.maxTokens,
      temperature: 0,
      // OCR 只需要按画面抄录。思考模式会反复推演并耗尽输出 token，
      // 最终只返回 reasoning_content，前端看起来就会一直卡在读取中。
      ...(cfg.model === "deepseek-flash" ? { thinking: { type: "disabled" } } : {}),
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(120000),
  });
  const raw = await res.text();
  if (!res.ok) throw new Error("DeepSeek HTTP " + res.status + ": " + raw.slice(0, 500));
  let payload;
  try { payload = JSON.parse(raw); }
  catch { throw new Error("DeepSeek 返回格式异常"); }
  const choice = payload.choices && payload.choices[0] ? payload.choices[0] : null;
  let text = choice && choice.message ? choice.message.content : "";
  text = String(text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  if (!text) {
    const reason = choice && choice.finish_reason ? choice.finish_reason : "unknown";
    if (reason === "length") {
      throw new Error("DeepSeek 推理 token 已用尽，未生成最终 JSON；请确认模型已关闭思考模式");
    }
    throw new Error("DeepSeek 没有返回最终 JSON（finish_reason=" + reason + "）");
  }
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error("DeepSeek JSON 解析失败：" + text.slice(0, 300)); }
  return { data, usage: payload.usage || null };
}

export function validateRemoteImages(images) {
  if (!Array.isArray(images) || images.length < 1 || images.length > 4) {
    throw Object.assign(new Error("请上传 1—4 张截图"), { code:"invalid_image_count" });
  }
  let total = 0;
  return images.map((value, index) => {
    const match = String(value || "").match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw Object.assign(new Error("第 " + (index + 1) + " 张不是受支持的图片"), { code:"invalid_image_type" });
    const bytes = Buffer.from(match[2], "base64").length;
    if (bytes > 10 * 1024 * 1024) {
      throw Object.assign(new Error("第 " + (index + 1) + " 张图片超过 10MB"), { code:"image_too_large" });
    }
    total += bytes;
    if (total > 32 * 1024 * 1024) {
      throw Object.assign(new Error("图片合计超过 32MB"), { code:"images_too_large" });
    }
    return String(value);
  });
}

