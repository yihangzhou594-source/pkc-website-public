import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { contextFixture as ctx, launchBrowser, seedContextFixture, startTestServer } from "./browser-test-fixture.mjs";

// Isolated playwright coverage for the commentary operator and OBS overlay.
const data = await fs.mkdtemp(path.join(os.tmpdir(), "pkc-commentary-rate-"));
let server;
let browser;
try {
  await seedContextFixture(data);
  const libraryPath = path.join(data, "library.json");
  const library = JSON.parse(await fs.readFile(libraryPath, "utf8"));
  library.series[0].teams[0].players = ["蓝队选手"];
  library.series[0].teams[1].players = ["红队选手"];
  await fs.writeFile(libraryPath, JSON.stringify(library));
  await fs.writeFile(path.join(data, "matches.json"), JSON.stringify({games:{[ctx.seriesId]:
    [1, 2, 3].map(id => ({id:String(id), matchKey:ctx.matchKey, ourId:ctx.blueId, oppId:ctx.redId, result:"win"})),
  }}));
  server = await startTestServer(data);
  const get = async (pathname) => (await fetch(server.url + pathname)).json();
  const lineups = [
    ["赵云", "孙尚香", "妲己", "亚瑟", "蔡文姬"],
    ["庄周", "后羿", "安琪拉", "吕布", "张飞"],
  ];
  for (const [index, winner] of ["right", "right", "right", "left"].entries()) {
    const swap = index >= 2;
    const response = await fetch(server.url + "/api/hero-stats/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stage: "循环赛", gameNo: index + 1, winner, teamLeft: ctx.blueTeam, teamRight: ctx.redTeam,
        left: { picks: lineups[swap ? 1 : 0] }, right: { picks: lineups[swap ? 0 : 1] },
      }),
    });
    assert.equal(response.ok, true, await response.text());
  }
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);

  let failNext = false;
  let delayBlue;
  let blueRequested;
  const delayedBlue = new Promise((resolve) => { delayBlue = resolve; });
  const waitingForBlue = new Promise((resolve) => { blueRequested = resolve; });
  let holdBlue = false;
  await page.route("**/api/hero-stats?*", async (route) => {
    const query = new URL(route.request().url()).searchParams;
    const team = query.get("team");
    assert.equal(query.get("stage"), "all");
    assert.equal(query.has("player"), false);
    if (failNext) {
      failNext = false;
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    }
    if (holdBlue && team === ctx.blueTeam) {
      blueRequested();
      await delayedBlue;
    }
    return route.continue();
  });

  await page.goto(server.url + "/director");
  await page.waitForFunction(() => window.__pkDirectorReady);
  await page.locator('button[data-scene="commentary"]').click();
  assert.equal(await page.locator("#cmRatePanel").evaluate((el) => el.closest(".ops-fold").open), true);
  await page.locator("#cmRatePanel > summary").click();
  const team = page.locator("#cmRateTeam");
  const hero = page.locator("#cmRateHero");
  const lookup = page.locator("#cmAchLookup");
  const msg = page.locator("#cmLookupMsg");
  const player = page.locator("#cmRatePlayer");
  assert.equal(await player.isDisabled(), true);
  const onAirBefore = (await get("/api/director/state")).onAir;

  await team.selectOption(ctx.blueTeam);
  await team.focus();
  await page.keyboard.press("Tab");
  assert.equal(await hero.evaluate((el) => el === document.activeElement), true);
  await hero.fill("赵云");
  await hero.press("Enter");
  await msg.filter({ hasText: /胜率 0%/ }).waitFor();
  assert.deepEqual(await player.locator("option").allTextContents(), ["不展示选手", "蓝队选手"]);
  await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/director/settings")),
    player.selectOption("蓝队选手"),
  ]);
  const state = await get("/api/director/state");
  assert.equal(state.preview.settings.commentary.banner.winRate, "0");
  assert.equal(state.preview.settings.commentary.banner.heroGames, 2);
  assert.equal(state.preview.settings.commentary.banner.player, "蓝队选手");
  assert.deepEqual(state.onAir, onAirBefore);

  await team.selectOption(ctx.redTeam);
  assert.equal(await player.inputValue(), "");
  assert.deepEqual(await player.locator("option").allTextContents(), ["不展示选手", "红队选手"]);
  await hero.fill("关羽");
  await lookup.click();
  await msg.filter({ hasText: "该队暂无此英雄的出场记录" }).waitFor();
  await hero.fill("赵云");
  failNext = true;
  await lookup.click();
  await page.getByRole("button", { name: "重试" }).click();
  await msg.filter({ hasText: /胜率 50%/ }).waitFor();

  holdBlue = true;
  await team.selectOption(ctx.blueTeam);
  await lookup.click();
  await waitingForBlue;
  await team.selectOption(ctx.redTeam);
  await lookup.click();
  await msg.filter({ hasText: /红队.*50%/ }).waitFor();
  const late = page.waitForResponse((response) => response.url().includes("team=" + encodeURIComponent(ctx.blueTeam)));
  delayBlue();
  await late;
  assert.match(await msg.textContent(), /红队.*50%/);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await lookup.evaluate((el) => el.getBoundingClientRect().right <= innerWidth), true);
  }
  const obs = await page.context().newPage();
  const obsErrors = [];
  obs.on("pageerror", (error) => obsErrors.push(error.message));
  const obsConnected = obs.waitForResponse((response) => response.url().endsWith("/api/obs/stream"));
  const obsResponse = await obs.goto(server.url + "/obs/commentary");
  assert.equal(obsResponse.status(), 200);
  assert.equal((await obsConnected).status(), 200);
  page.on("dialog", (dialog) => dialog.accept());
  const pushed = page.waitForResponse((response) =>
    response.url().endsWith("/api/director/push") && response.ok());
  await page.locator("#btnPush").click();
  const onAir = (await (await pushed).json()).onAir;
  assert.equal(onAir.scene, "commentary");
  assert.equal(onAir.settings.commentary.banner.winRateTeam, ctx.redTeam);
  await obs.locator(".st-bn-achtext em").filter({ hasText: /红队.*队伍胜率 50%/ })
    .waitFor({ timeout: 8000 }).catch(async (error) => {
      throw new Error(`${error.message}
OBS 错误：${obsErrors.join(", ")}
${await obs.locator("body").innerText()}`);
    });
  await page.locator("#cmRatePanel > summary").click();
  async function editBanner(field, value, edit) {
    const saved = page.waitForResponse((response) =>
      response.url().endsWith("/api/director/settings") && response.ok() &&
      response.request().postDataJSON().patch.banner?.[field] === value);
    await edit();
    await saved;
  }
  const bannerType = page.locator("#cmBannerType");
  await editBanner("type", "substitution", () => bannerType.selectOption("substitution"));
  await bannerType.selectOption("achievement");
  await page.locator("#cmAchTeam").selectOption(ctx.blueTeam);
  await page.locator("#cmAchPreset").selectOption("wins");
  await page.locator("#cmAchLookupData").click();
  await page.waitForFunction(() => document.querySelector("#cmAchTitle").value === "本届赛事首胜");
  assert.equal((await get("/api/director/state")).preview.settings.commentary.banner.type, "substitution");
  await editBanner("title", "本届赛事首胜", () => page.locator("#cmAchStage").click());
  await page.waitForFunction(() => document.querySelector("#cmAchStatus").textContent.includes("已送入"));
  const staged = await get("/api/director/state");
  assert.equal(staged.preview.settings.commentary.banner.title, "本届赛事首胜");
  assert.notEqual(staged.onAir.settings.commentary.banner.title, "本届赛事首胜");
  await page.locator("#btnPush").click();
  await obs.locator(".st-bn-achtext").filter({hasText:"本届赛事首胜"}).waitFor();
  const schedule = await context.newPage();
  schedule.setDefaultTimeout(10000);
  await schedule.goto(server.url + "/generator");
  await schedule.locator('[data-tab="bracket"]').click();
  await schedule.locator('.bk-pick.w[data-k="R16-1"][data-s="a"]').filter({hasText:ctx.blueTeam}).waitFor({state:"attached"});
  assert.equal(await schedule.locator('.bk-format[data-k="R16-1"]').inputValue(), "5");
  console.log("test-commentary-hero-rate: ok");
} finally {
  try { await browser?.close(); }
  finally {
    await server?.stop();
    await fs.rm(data, { recursive: true, force: true });
  }
}

