// Year-in-review artwork and playful engineering analogies, not vehicle specifications.
// The two most characteristic signals have weights 2 and 1 respectively.
const models = [
  ["T03","薄荷绿","#147263","轻量效率派","轻巧补丁","嘀嘀！小补丁也能解决大麻烦。","small","days","微型车"],
  ["A05","柠檬黄","#946000","创意先锋","灵感启动","脑袋上的小灯泡，又亮了一次！","features","small","两厢车"],
  ["A10","晴空蓝","#146092","多面探索者","多路探索","下一站，去新仓库探个险吧！","repos","features","小型 SUV"],
  ["B01","冰川银","#47597a","高效交付者","顺畅交付","分支都上车了吗？我们要发版啦！","merge","days","轿车"],
  ["B10","珊瑚橙","#ad450f","均衡多面手","全程巡航","左手写功能，右手补测试，忙得团团转！","balance","review","紧凑型 SUV"],
  ["Lafa5","电光紫","#6440b2","性能极客","性能调校","咻！又帮大家省下了一点等待时间。","perf","refactor","运动两厢车"],
  ["C01","香槟金","#815733","技术实干家","结构焕新","给老代码梳梳毛，今天也要顺顺的。","refactor","small","轿车"],
  ["C10","松石绿","#006b69","跨域开拓者","跨仓协同","从这个仓库捎点好点子，送去下一个。","repos","review","SUV"],
  ["C11","暮光蓝","#345881","可靠中坚","长途续航","慢慢开也没关系，我陪你跑完全程。","days","fix","SUV"],
  ["C16","珍珠白","#416974","团队守护者","协作护航","先别急着合并，让我再看一眼弯道。","review","test","SUV"],
  ["D19","深海蓝","#174575","疑难攻坚手","复杂路况","大块头来啦！最难啃的故障交给我。","high","fix","大型 SUV"],
  ["D99","勃艮第红","#8c3450","全局统筹者","全队领航","伙伴们坐稳啦，咱们一起去交付！","team","merge","MPV"],
];
export const fleet = models.map(([model, paint, accent, role, perk, quote, first, second, body], index) =>
  ({ model, paint, accent, role, perk, quote, first, second, body, id: model.toLowerCase(), number: String(index+1).padStart(2,"0") }));

const unit = (n, max) => Math.min(1, Math.max(0, Number(n) / max || 0));
function profile(recap) {
  const s = recap.summary ?? {};
  const count = key => recap.codeStyle?.commitKeywords?.find(k => k.key === key)?.count ?? 0;
  const share = key => unit(count(key), Math.max(5, s.totalCommits || 0) * .3);
  const lines = recap.codeStyle?.avgCommitLines;
  const signals = {
    small: lines > 0 ? unit(30, lines) : 0, features: share("feat"), perf: share("perf"),
    refactor: share("refactor"), fix: share("fix"), test: share("test"),
    days: unit(s.activeDays, 150), merge: unit(s.mrsMerged, 120), review: unit(s.reviewsGiven, 80),
    repos: unit(s.reposCount, 12), high: unit(s.highSeverityIssuesResolved, 5),
  };
  signals.team = Math.min(signals.review, signals.repos);
  signals.balance = Math.min(signals.features, signals.test, signals.days, signals.merge);
  const axes = [unit(s.totalCommits, 400)*.5 + signals.merge*.5, signals.days,
    (signals.perf+signals.refactor)/2, (signals.test+signals.fix+signals.high)/3, signals.review, signals.repos];
  return { signals, axes: axes.map(v => Math.round(100*v)) };
}

export function vehicle(recap, forcedId) {
  const { signals, axes } = profile(recap);
  const scores = fleet.map(car => {
    const a = signals[car.first], b = signals[car.second];
    return { car, score: Math.round(100*(2*a+b)/3), strength: 2*a+b };
  });
  const choice = forcedId ? scores.find(v => v.car.id === String(forcedId).toLowerCase())
    : scores.sort((a,b) => b.strength-a.strength)[0];
  if (!choice) throw new Error("Unknown character ID. Choose " + fleet.map(c=>c.id).join(", "));
  const { car, score } = choice;
  const s = recap.summary ?? {};
  const distance = (Number(s.totalCommits)||0)*2 + (Number(s.reviewsGiven)||0)*5 + (Number(s.issuesResolved)||0)*10;
  const plate = "LP-" + car.model.toUpperCase() + "-" + String(Math.abs(Math.round(distance))%1000).padStart(3,"0");
  return { car, score, axes, distance, plate };
}

export function vehicleCharacter(recap, id) {
  const { car, score } = vehicle(recap, id);
  return { cast:"leapmotor", id:car.id, name:"零跑 "+car.model, alias:car.paint,
    codename:car.model, roleTitle:car.role, matchScore:score, quote:car.quote, runnerUp:null,
    matchReasons:[car.perk], safeMatchReasons:[car.perk], palette:{ primary:car.accent }, avatarDataUri:null };
}
