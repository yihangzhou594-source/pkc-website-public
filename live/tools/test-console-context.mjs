import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { contextFixture, launchBrowser, seedContextFixture, startTestServer } from "./browser-test-fixture.mjs";

// Browser (playwright) smoke test with private data and a system-assigned port.
const ctx = { ...contextFixture, gameId:"test-game", gameLabel:"第1局" };
const data = await fs.mkdtemp(path.join(os.tmpdir(), "pkc-context-smoke-"));
let server;
let browser;
try {
  await seedContextFixture(data);
  await fs.writeFile(path.join(data,"matches.json"), JSON.stringify({
    games:{ [ctx.seriesId]:[{ id:ctx.gameId, matchKey:ctx.matchKey, ourId:ctx.blueId, oppId:ctx.redId, label:ctx.gameLabel, rows:[] }] },
  }));
  server = await startTestServer(data);
  const API = server.url;
  const contextResponse = await fetch(API + "/api/director/context", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ctx),
  });
  if (!contextResponse.ok) throw new Error("设置测试上下文失败：" + await contextResponse.text());

  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1680, height: 1050 } });
  await page.route("**/api/store/**", (r) =>
    r.request().method() === "POST" ? r.abort() : r.continue());
  await page.goto(API + "/director", { waitUntil: "load" });
  await page.waitForFunction(() => window.__pkDirectorReady, null, { timeout: 20000 });
  await page.waitForFunction(
    (blue) => document.querySelector("#ivBlue") && document.querySelector("#ivBlue").value === blue,
    ctx.blueTeam,
    { timeout: 8000 },
  );
  const details = page.locator("#wkContextDisclosure");
  if (await details.getAttribute("open") !== null) throw new Error("小局详情默认应收起");
  await details.locator("summary").click();
  if (!await details.locator("#wkCtxGame").isVisible()) throw new Error("小局详情未展开");
  await page.keyboard.press("Escape");
  if (await details.getAttribute("open") !== null) throw new Error("Esc 未收起小局详情");

  const out = await page.evaluate(() => ({
    chip: document.querySelector("#wkCtxMatch").textContent,
    follow: document.querySelector("#ivFollow").checked,
    blue: document.querySelector("#ivBlue").value,
    red: document.querySelector("#ivRed").value,
  }));
  console.log(JSON.stringify(out, null, 2));

  if (!out.chip.includes("16强1")) throw new Error("小局详情未显示场次");
  if (!out.follow) throw new Error("赛间板跟随开关默认应为开");
  if (out.blue !== ctx.blueTeam || out.red !== ctx.redTeam) throw new Error("赛间板未跟随上下文");
  for (const width of [760, 761, 999, 1000, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height:1050 });
    const layout = await page.evaluate(() => {
      const monitor = document.querySelector("#view-director .stage").getBoundingClientRect();
      const editor = document.querySelector("#view-director .ops").getBoundingClientRect();
      const push = document.querySelector("#btnPush").getBoundingClientRect();
      return {
        sideBySide:editor.left >= monitor.right && Math.abs(editor.top - monitor.top) < 2,
        stacked:editor.top >= monitor.bottom,
        pushVisible:push.width > 0 && push.left >= 0 && push.right <= innerWidth,
        overflow:document.documentElement.scrollWidth > innerWidth,
      };
    });
    if (width >= 1000 ? !layout.sideBySide : !layout.stacked) throw new Error("导播排版断点错误：" + width);
    if (layout.overflow || !layout.pushVisible) throw new Error("导播横向溢出或推送不可达：" + width);
  }
  await page.setViewportSize({ width:1680, height:1050 });
  const monitor = page.frameLocator("#stageFrame");
  await monitor.locator("#stage .empty").waitFor();
  await page.getByRole("button", { name:"BP 操作台" }).click();
  await page.waitForURL((url) => url.pathname === "/director/bp");
  await page.reload();
  await page.locator("#bpOps").waitFor();
  await monitor.getByText("BP：等待导播台开始本局").waitFor();
  await monitor.locator("body").evaluate(() => { window.pkcMonitorRetained = true; });
  await page.locator('.seg [data-mode="live"]').click();
  await monitor.getByText("BP：等待导播台开始本局").waitFor({ state:"hidden" });
  await page.locator('.seg [data-mode="preview"]').click();
  await monitor.getByText("BP：等待导播台开始本局").waitFor();
  if (!await monitor.locator("body").evaluate(() => window.pkcMonitorRetained))
    throw new Error("切换场景或监看模式重载了监看页");

  await page.locator("#bpStart").click();
  await monitor.locator(".b2 > .b2-board").waitFor();
  if (!await monitor.locator(".b2").evaluate((node) =>
    node.childElementCount === 1 && node.offsetTop >= document.getElementById("stage").offsetHeight / 2))
    throw new Error("BP 画面应只在下方显示禁选板");
  const hero = page.locator("#bpGrid .bp-hero").first();
  await hero.waitFor();
  await hero.evaluate(node => { node.pkcRetained = true; });
  await hero.click();
  const banPreview = monitor.locator(".b2-bh-ban.is-preselect");
  await banPreview.locator("img").waitFor();
  if (await banPreview.evaluate(node => getComputedStyle(node, "::after").content) !== "none")
    throw new Error("预选禁用提前显示了斜杠");
  await banPreview.locator("img").evaluate(node => { node.pkcRetained = true; });
  await page.locator("#bpLock").click();
  const lockedBan = monitor.locator(".b2-bh-ban.is-locked");
  await lockedBan.locator("img").waitFor();
  if (!await lockedBan.locator("img").evaluate(node => node.pkcRetained))
    throw new Error("禁用锁定重建了预选图片");
  if (await lockedBan.evaluate(node => getComputedStyle(node, "::after").content) === "none")
    throw new Error("锁定禁用缺少斜杠");
  await page.waitForFunction(() => document.querySelector("#bpGrid .bp-hero")?.disabled);
  if (!await hero.evaluate(node => node.pkcRetained)) throw new Error("BP 操作重建了英雄按钮");
  for (let i = 0; i < 3; i++) {
    const changed = page.waitForResponse(response => response.url().endsWith("/api/director/bp/lock") && response.ok());
    await page.locator("#bpEmpty").click();
    await changed;
  }
  const nextHero = page.locator("#bpGrid .bp-hero:enabled").first();
  await nextHero.click();
  const pickPreview = monitor.locator(".b2-h-body.is-preselect img");
  await pickPreview.waitFor();
  if (Number(await pickPreview.evaluate(node => getComputedStyle(node).opacity)) >= 1)
    throw new Error("选人预览没有淡化");
  await nextHero.click();
  await pickPreview.waitFor({ state:"hidden" });
  await nextHero.click();
  await pickPreview.waitFor();
  await page.locator("#bpLock").click();
  await pickPreview.waitFor({ state:"hidden" });
  await monitor.locator(".b2-h-body img").waitFor();
  await page.getByText("编辑本局英雄分路", { exact:true }).click();
  const adjustedLane = page.waitForResponse(response => response.url().endsWith("/api/director/bp/lane") && response.ok());
  await page.locator("#bpLaneFields select").first().selectOption("中路");
  const laneResponse = await (await adjustedLane).json();
  if (laneResponse.bpDataSync !== "saved") throw new Error("分路未保存到对局");
  const matches = await (await fetch(API + "/api/store/matches")).json();
  const linked = matches.bpGames[ctx.seriesId + "::" + ctx.gameId];
  if (linked.blue.picks[0].lane !== "中路" || linked.blue.bans.length !== 1)
    throw new Error("对局未保存已锁定的选禁与分路");
  if (await monitor.locator(".bp-promo.is-placeholder").count() !== 3)
    throw new Error("BP 预览缺少三条宣传栏");
  const emblem = monitor.locator(".b2-seam img");
  await emblem.waitFor();
  if (!await emblem.evaluate(img => img.getAttribute("src") === "/assets/pkc-emblem.png"))
    throw new Error("BP 板中线缺少 PKC 徽标");
  await page.getByText("上方三条宣传栏", { exact:true }).click();
  const firstPromo = page.locator('[data-bp-promo="promo1"]');
  await firstPromo.locator("[data-promo-text]").fill("PKC 宣传示例");
  await firstPromo.locator("[data-promo-text]").press("Tab");
  await monitor.getByText("PKC 宣传示例", { exact:true }).waitFor();
  await page.getByText("BP 背景图", { exact:true }).click();
  const imageData = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#808000";
    ctx.fillRect(0, 0, 32, 18);
    return canvas.toDataURL().split(",")[1];
  });
  await firstPromo.locator("[data-promo-file]").setInputFiles({
    name:"test-promo.png", mimeType:"image/png", buffer:Buffer.from(imageData, "base64"),
  });
  await page.waitForFunction(() =>
    document.querySelector("#stageFrame").contentDocument.querySelector(".bp-promo img")?.naturalWidth === 32);
  await page.locator("#bpBackgroundFile").setInputFiles({
    name:"test-bp-background.png", mimeType:"image/png", buffer:Buffer.from(imageData, "base64"),
  });
  const background = monitor.locator(".scene-bg.bp-custom img");
  await background.waitFor();
  await page.waitForFunction(() =>
    document.querySelector("#stageFrame").contentDocument.querySelector(".scene-bg.bp-custom img")?.naturalWidth === 32);
  const board = monitor.locator(".b2-board");
  await board.evaluate(node => { node.pkcRetained = true; });
  const adjusted = page.waitForResponse(response => response.url().endsWith("/api/director/settings")
    && response.request().postDataJSON()?.patch?.background?.fit === "contain" && response.ok());
  await page.locator("#bpBackgroundFit").selectOption("contain");
  await adjusted;
  await page.waitForFunction(() =>
    document.querySelector("#stageFrame").contentDocument.querySelector(".scene-bg.bp-custom img")?.style.objectFit === "contain");
  if (!await board.evaluate(node => node.pkcRetained)) throw new Error("修改背景重建了 BP 板");
  await page.locator("#btnPush").click();
  for (const width of [390, 760, 1000, 1680]) {
    await page.setViewportSize({ width, height:720 });
    await page.waitForFunction(() => Boolean(document.querySelector("#sceneList .scene .live")));
    const overflow = await page.locator("#sceneList .scene").evaluateAll((buttons) =>
      buttons.filter(button => {
        const box = button.getBoundingClientRect();
        return [...button.querySelectorAll(".scene-label, .live")].some(label => {
          const range = document.createRange();
          range.selectNodeContents(label);
          return [...range.getClientRects()].some(rect =>
            rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom);
        });
      }).map(button => button.dataset.scene));
    if (overflow.length) throw new Error("场景轨文字溢出 " + width + "px：" + overflow.join(", "));
  }
  await page.setViewportSize({ width:1680, height:1050 });
  const obs = await browser.newPage();
  await obs.goto(API + "/obs/bp");
  await obs.locator(".b2").waitFor();
  await obs.getByText("PKC 宣传示例", { exact:true }).waitFor();
  await obs.waitForFunction(() => document.querySelector(".bp-promo img")?.naturalWidth === 32);
  if (await obs.locator(".bp-promo:visible").count() !== 1) throw new Error("直播显示了空宣传栏");
  await obs.waitForFunction(() =>
    document.querySelector(".scene-bg.bp-custom img")?.naturalWidth === 32);
  await obs.close();
  await page.bringToFront();
  await page.locator("#bpBackgroundReset").click();
  await background.waitFor({ state:"detached" });

  await page.locator('#sceneList [data-scene="interval"]').click();
  await page.locator("#ivAutoStart").check();
  await page.locator("#ivAutoStartSeconds").fill("10");
  await page.locator("#ivAutoStartSeconds").press("Tab");
  // This fixture has no starting roster, so the operator must confirm the readiness warning.
  page.once("dialog", (dialog) => dialog.accept());
  const pushed = page.waitForResponse((response) =>
    response.url().endsWith("/api/director/push") && response.ok());
  await page.locator("#btnPush").click();
  const interval = await (await pushed).json();
  if (!interval.live?.countdown.running || interval.live.countdown.durationMs !== 10000)
    throw new Error("赛间推送未按设定开表 " + JSON.stringify(interval.live?.countdown));
  const clock = monitor.locator(".iv-clock");
  await page.waitForFunction(() => {
    const current = document.querySelector("#stageFrame").contentDocument.querySelector(".iv-clock");
    return /^00:0[1-9]$|^00:10$/.test(current?.textContent || "");
  }, null, { timeout:5000 });
  await clock.evaluate((node) => { node.closest(".iv-mid").pkcRetained = true; });
  const initialClock = await clock.textContent();
  await page.waitForFunction((initial) => {
    const current = document.querySelector("#stageFrame").contentDocument.querySelector(".iv-clock");
    return current?.textContent && current.textContent !== initial;
  }, initialClock, { timeout:5000 });
  if (!await clock.evaluate((node) => node.closest(".iv-mid").pkcRetained))
    throw new Error("赛间走表重建了画面节点");
  await page.locator("#btnPause").click();
  await page.waitForFunction(() => !document.querySelector("#btnResume").disabled);
  await page.locator("#btnResume").click();
  await page.waitForFunction(() => !document.querySelector("#btnPause").disabled);

} finally {
  try { await browser?.close(); }
  finally {
    await server?.stop();
    await fs.rm(data, { recursive:true, force:true });
  }
}
