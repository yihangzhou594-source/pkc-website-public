(() => {
  const ids = new Map([
    ["闪现", 80115], ["惩击", 80104], ["终结", 80108], ["狂暴", 80110],
    ["疾跑", 80109], ["治疗术", 80102], ["干扰", 80105], ["晕眩", 80103],
    ["净化", 80107], ["弱化", 80121], ["传送", 80118], ["雾行千山", 80119],
  ]);
  window.PKCSummoner = Object.freeze({
    names: Object.freeze([...ids.keys()]),
    url(name) {
      const id = ids.get(String(name ?? "").trim());
      return id ? `/assets/summoner/${id}.png` : "";
    },
  });
})();
