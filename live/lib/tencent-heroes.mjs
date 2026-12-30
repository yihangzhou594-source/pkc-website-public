let tencentHeroesCache = { expires: 0, heroes: null };
export async function getTencentHeroes() {
  if (tencentHeroesCache.heroes && Date.now() < tencentHeroesCache.expires) return tencentHeroesCache.heroes;
  const response = await fetch('https://pvp.qq.com/web201605/js/herolist.json', { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('腾讯英雄目录暂不可用');
  const raw = await response.json();
  const heroes = raw.map((h) => ({ id: String(h.ename), name: String(h.cname || '') })).filter((h) => /^\d+$/.test(h.id) && h.name);
  tencentHeroesCache = { heroes, expires: Date.now() + 6 * 60 * 60 * 1000 };
  return heroes;
}

