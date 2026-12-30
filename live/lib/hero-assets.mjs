import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const HERO_DROP = ["透明图层", "透明", "重做", "皮肤", "拷贝", "副本", "复制", "final", "半身像"];

function normHero(filename) {
  let s = filename.replace(/\.[^.]+$/, "").replace(/\u3000/g, " ").trim();
  s = s.replace(/[（(]\s*\d+\s*[)）]/g, "");
  for (const w of HERO_DROP) s = s.replace(new RegExp(w, "gi"), "");
  s = s.replace(/\s*\d+$/, "");
  s = s.split(/[-–—_·]/)[0].trim().replace(/\s+/g, "");
  const variant = /^元流之子[（(](坦克|法师|刺客|射手|辅助)[）)]$/.exec(s);
  if (variant) return "元流之子(" + variant[1] + ")";
  if (s.startsWith("元流之子")) s = "元流之子";
  return s;
}

function imageMeta(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(Math.min(65536, fs.statSync(file).size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
      const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
      const colorType = buf[25];
      let alpha = colorType === 4 || colorType === 6;
      if (colorType === 3) alpha = buf.includes(Buffer.from("tRNS"));
      return { w, h, alpha, format: "png" };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length - 9) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), alpha: false, format: "jpg" };
        }
        i += 2 + len;
      }
      return { w: 0, h: 0, alpha: false, format: "jpg" };
    }
  } catch { /* ignore */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  return { w: 0, h: 0, alpha: false, format: "?" };
}

const NON_HERO = ["kv", "海报", "界面", "峡谷", "朋友节", "盛典", "周年", "集合", "原画", "平面", "焰火", "午后", "云上", "元灯", "星梦"];

// Production static assets are immutable by content, not by the build clock.
function contentVersion(roots, list) {
  const entries = [];
  for (const [kind, root] of roots) {
    if (!root || !fs.existsSync(root)) continue;
    const walk = dir => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const filename = path.join(dir, item.name);
        if (item.isDirectory()) walk(filename);
        else if (item.isFile() && /\.(png|jpe?g|webp)$/i.test(item.name)) entries.push([kind + '/' + path.relative(root,filename).split(path.sep).join('/'), createHash('sha256').update(fs.readFileSync(filename)).digest('hex')]);
      }
    };
    walk(root);
  }
  if (list && fs.existsSync(list)) entries.push(['list',createHash('sha256').update(fs.readFileSync(list)).digest('hex')]);
  entries.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0,24);
}

export function scanHeroAssets({ hero, thumb, opt, list, officialIcons, stable = false }) {
  const heroRoot = hero;
  const heroes = {}, others = [], all = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      const ext = path.extname(e.name).toLowerCase();
      if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) continue;
      const rel = path.relative(heroRoot, full).split(path.sep).join("/");
      const st = fs.statSync(full);
      const meta = imageMeta(full);
      const hero = normHero(e.name);
      const rec = {
        file: e.name, rel, hero, skin: /[-–—_·]/.test(e.name.replace(/\.[^.]+$/, "")),
        thumb: path.posix.join(...path.dirname(rel).split(path.sep), path.basename(rel).replace(/\.[^.]+$/, ".webp")),
        w: meta.w, h: meta.h, alpha: meta.alpha, format: meta.format, bytes: st.size, mtime: stable ? 0 : st.mtimeMs
      };
      const webpRel = rec.thumb.replace(/\//g, path.sep);
      rec.opt = fs.existsSync(path.join(opt, webpRel)) ? rec.thumb : null;
      if (!fs.existsSync(path.join(thumb, webpRel))) rec.thumb = null;
      const low = e.name.toLowerCase();
      const isAsset = ext === ".jpg" || ext === ".jpeg" || NON_HERO.some(k => low.includes(k));
      all.push(rec);
      if (isAsset) others.push(rec);
      else (heroes[hero] = heroes[hero] || []).push(rec);
    }
  };
  walk(heroRoot);

  let official = [];
  try {
    official = fs.readFileSync(list, "utf8").split(/[、\r\n]+/).map(s => s.trim()).filter(Boolean);
  } catch { /* 名单缺失时跳过校验 */ }
  const base = new Map(official.map(n => [n.replace(/[（(].*?[)）]/g, ""), n]));

  for (const name of official) {
    if (/^元流之子[（(]/.test(name)) base.set(normHero(name + ".png"), name);
  }

  const issues = Object.keys(heroes)
    .filter(h => official.length && !base.has(h))
    .map(h => {
      let best = null, score = 0;
      for (const off of base.keys()) {
        let head = 0;
        for (let i = 0; i < Math.min(h.length, off.length); i++) { if (h[i] !== off[i]) break; head++; }
        let tail = 0;
        for (let i = 1; i <= Math.min(h.length, off.length); i++) { if (h[h.length - i] !== off[off.length - i]) break; tail++; }
        let same = 0;
        for (const c of new Set(h)) if (off.includes(c)) same++;
        let sc = Math.max(head, tail, same);
        if (h.length === off.length) {
          const ham = [...h].filter((c, i) => c !== off[i]).length;
          sc = Math.max(sc, h.length - ham + 1);
        }
        if (sc > score) { best = off; score = sc; }
      }
      return { hero: h, suggest: score >= 2 ? best : null, files: heroes[h].map(r => r.rel) };
    });

  return { heroes, others, official, issues, scannedAt: stable ? contentVersion([["hero",hero],["thumb",thumb],["opt",opt],["hicon",officialIcons]],list) : Date.now(), total: all.length };
}
