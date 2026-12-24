// Original 96-unit busts. Silhouette, hair colour and accessory are independent of ranking.
import { extraHeroes } from "./casts.mjs";

const haircuts = {
  spikes: "M16 54 9 29 21 32 18 14 34 21 39 4 49 15 66 3 64 18 81 12 74 29 87 27 80 54 71 43 63 31 51 41 43 29 30 41 26 36Z",
  fringe: "M16 58Q3 11 43 10Q86 3 80 57L69 38 63 45 58 30 41 43 46 32 30 41 30 32Z",
  bob: "M15 61Q1 8 48 9Q93 8 81 61L69 41 67 35H52L48 26 46 35H29L23 49Z",
  sweep: "M16 55Q7 19 31 17L21 9Q85 0 80 55L69 40 65 29Q42 45 26 36Z",
  bun: "M16 54Q11 19 37 18C20 -2 76 -2 59 18Q85 20 80 54L68 35 48 25 28 35Z",
};
const details = {
  band: '<path d="M17 29Q48 22 79 29V38Q48 32 17 38Z"/><path d="M42 26H54V35H42Z" fill="white"/>',
  hat: '<path d="M22 30L27 10Q48 4 69 10L74 30Z"/><rect x="5" y="26" width="86" height="8" rx="4"/>',
  crown: '<path d="M25 32L20 12 37 21 48 5 59 21 76 12 71 32Z"/><circle cx="48" cy="23" r="4" fill="white"/>',
  glasses: '<g fill="none" stroke-width="3"><circle cx="35" cy="51" r="10"/><circle cx="61" cy="51" r="10"/><path d="M45 51H51"/></g>',
  beard: '<path d="M24 58Q48 75 72 58Q69 78 48 87Q27 78 24 58Z"/>',
  jewel: '<path d="M48 27L54 34 48 41 42 34Z"/><circle cx="18" cy="61" r="4"/><circle cx="78" cy="61" r="4"/>',
  mask: '<path d="M21 56Q48 62 75 56Q66 78 48 78Q28 77 21 56Z"/>',
};
const styles = {
  naruto: ["spikes gold band","fringe ink","spikes silver mask","bun ink","bob pink jewel","spikes gold","sweep ink band","bob ink band","fringe violet jewel","spikes silver band"],
  "one-piece": ["fringe ink hat","spikes green","bob orange","fringe brown band","sweep gold","bob brown hat","bob ink","spikes blue glasses","bun ink hat","bun blue beard"],
  "dragon-ball": ["spikes ink","spikes violet","bob green band","spikes gold glasses","bob blue","bun brown band","fringe violet","spikes brown","sweep silver glasses","sweep gold jewel"],
  conan: ["spikes ink glasses","bob brown","sweep ink beard","bun silver glasses","fringe ink band","sweep gold","spikes brown band","sweep ink hat","fringe violet","sweep brown hat"],
  "three-kingdoms": ["bun ink hat","bun silver band","sweep ink crown","bun brown beard","bun green beard","spikes ink beard","bun ink jewel","sweep silver beard","bun silver beard","bun orange crown"],
  "journey-to-the-west": ["spikes orange crown","bob gold crown","bob brown band","spikes orange beard","sweep silver jewel","bun silver jewel","bun ink band","sweep ink jewel","bun gold beard","bun violet crown"],
};
const colors = { gold:"#f6bc30", ink:"#25223b", silver:"#c6d4ee", pink:"#fc91ab", violet:"#7554ad", green:"#32986d", orange:"#ef7429", brown:"#81422b", blue:"#398fca" };
const portraits = new Map();
for (const [series, heroes] of Object.entries(extraHeroes)) {
  heroes.forEach((hero, i) => portraits.set(hero.id, { hero, style: styles[series][i] }));
}

export function portrait(id, mono) {
  const entry = portraits.get(id);
  if (!entry) return null;
  const [cut, color, accessory] = entry.style.split(" ");
  const { primary, secondary, surface } = entry.hero.palette;
  const ink = "#191a2c";
  const accent = mono ? "white" : secondary;
  const skin = mono ? "white" : "#ffdfbd";
  return `<g stroke="${ink}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
  <circle cx="48" cy="48" r="46" fill="${mono ? "white" : surface}"/>
  <path d="M17 83Q21 69 48 69Q75 69 79 83Q48 105 17 83Z" fill="${mono ? ink : primary}"/>
  <path d="M30 73L48 90 66 73" fill="none" stroke="${accent}" stroke-width="5"/>
  <g fill="${skin}"><circle cx="20" cy="52" r="7"/><circle cx="76" cy="52" r="7"/>
  <rect x="19" y="17" width="58" height="59" rx="27"/></g>
  <path d="${haircuts[cut]}" fill="${mono ? ink : colors[color]}"/>
  <g fill="${ink}"><ellipse cx="35" cy="51" rx="3" ry="5"/><ellipse cx="61" cy="51" rx="3" ry="5"/></g>
  <path d="M34 49h1M60 49h1" stroke="white"/>
  <path d="M43 63Q48 68 53 63" fill="none"/>
  <g fill="${accent}">${details[accessory] ?? ""}</g></g>`;
}
