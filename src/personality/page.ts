import { questions, profiles, score } from "./quiz.js";

export function page(): string {
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>工程师人格实验室</title>
<style>
*{box-sizing:border-box}body{background:#eef2ed;color:#162e32;font:16px/1.6 system-ui;margin:0}
main{width:min(94%,620px);margin:6vh auto}header,nav{display:flex;align-items:center;justify-content:space-between;gap:10px}
header{font:700 13px monospace;letter-spacing:1px;margin:20px 0}section{background:white;padding:clamp(18px,5vw,36px);border-radius:22px}
h1{font-size:clamp(23px,5vw,30px);line-height:1.4;margin:22px 0}p,footer{color:#506769}footer{font-size:13px;margin-top:16px}
button{color:inherit;border:1px solid #c6d6d3;background:white;border-radius:12px;font:inherit;padding:12px 16px;cursor:pointer}
button:hover,button:focus-visible{background:#dbf7e9;border-color:#127666}
.primary{background:#126559;color:white;border-color:#126559}.primary:hover,.primary:focus-visible{background:#08483f}
.choice{display:block;text-align:left;width:100%;margin:12px 0;padding:18px}.choice b{color:#137a68;margin-right:16px}
progress,canvas{width:100%;accent-color:#126559}canvas{border-radius:14px}nav{margin-top:22px;flex-wrap:wrap}
</style>
<main><header>ENGINEER / 16 <span>● 本地运行</span></header>
<section id="app" aria-live="polite"></section>
<footer>工程师趣味自测 · 非官方 MBTI · 答案仅在当前页面内存中保留</footer></main>
<script>
const bank = ${JSON.stringify(questions)}, profiles = ${JSON.stringify(profiles)};
const score = ${score.toString()};
const app = document.querySelector('#app');
let count, answers;
function start(){
  answers = '';
  app.innerHTML = '<h1>你是哪一型工程师？</h1><p>从第一次读代码，到深夜排查故障。面对同一个问题，你习惯先做什么？</p><p>选更接近平时做法的一项。快测结束可保留答案继续完整版。</p><nav><button class="primary">快速体验 · 16 题</button><button>完整测试 · 60 题</button></nav>';
  app.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{ count=i?60:16; draw() });
}
function draw(){
  if(answers.length===count) return report();
  const q=bank[answers.length];
  app.innerHTML='<header>QUESTION '+q.id+' / '+count+'</header><progress max="'+count+'" value="'+answers.length+'"></progress><h1>'+q.prompt+'</h1>'+
    ['A','B'].map(k=>'<button class="choice"><b>'+k+'</b>'+q[k]+'</button>').join('')+
    '<nav><button id="back">上一题</button><button id="reset">重新开始</button></nav>';
  app.querySelectorAll('.choice').forEach((b,i)=>b.onclick=()=>{answers+=i?'B':'A';draw()});
  app.querySelector('#back').disabled=!answers;
  app.querySelector('#back').onclick=()=>{answers=answers.slice(0,-1);draw()};
  app.querySelector('#reset').onclick=start;
}
function report(){
  const r=score(bank.slice(0,count),answers,profiles);
  app.innerHTML='<canvas width="1080" height="1320"></canvas><nav><button class="primary" id="save">保存 PNG</button>'+
    (count===16?'<button id="more">继续至 60 题</button>':'')+'<button id="restart">重测</button></nav>';
  const card=app.querySelector('canvas'), c=card.getContext('2d');
  card.setAttribute('aria-label',[r.type,r.title,r.strength,r.blindSpot,r.tip].join(' '));
  const mint='#9df8c8', white='#f4fffa';
  function label(s,x,y,size,color=white){
    c.fillStyle=color;c.font='600 '+size+'px system-ui';c.fillText(s,x,y,1000-x);
  }
  c.fillStyle='#0b3437';c.fillRect(0,0,1080,1320);
  label('ENGINEER / 16                                     '+count+' 题',72,100,34,mint);
  label(r.type,68,272,152);label(r.title,76,365,62,mint);
  r.dimensions.forEach(({axis,left,right},i)=>{
    const y=470+i*83;
    label(axis[0]+' '+left,76,y,36);label(right+' '+axis[1],900,y,36);
    c.fillStyle='#628184';c.fillRect(212,y-25,650,20);
    c.fillStyle=mint;c.fillRect(212,y-25,650*left/(left+right),20);
  });
  [r.strength,r.blindSpot,r.tip].forEach((s,i)=>{
    label(['优势','留意','建议'][i],76,860+i*113,31,mint);
    label(s,76,914+i*113,40);
  });
  label('工程师趣味自测 · 非官方 MBTI',76,1250,30,mint);
  app.querySelector('#save').onclick=()=>{
    const a=document.createElement('a');a.download='engineer-'+r.type+'.png';a.href=card.toDataURL();a.click();
  };
  if(count===16) app.querySelector('#more').onclick=()=>{count=60;draw()};
  app.querySelector('#restart').onclick=start;
}
start();
</script></html>`;
}
