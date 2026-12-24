import { readFileSync } from "node:fs";
import { questions, profiles, score, quickCount, scale } from "./quiz.js";

export function page(): string {
  const art = readFileSync(new URL("../../assets/personality.webp", import.meta.url)).toString("base64");
  return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>找找你的性格搭档</title>
<style>
*{box-sizing:border-box}body{background:#eff6f1;color:#103e36;font:17px/1.6 system-ui;margin:0}
main{width:min(94%,600px);margin:4vh auto}nav,header{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
section{background:#fffef8;padding:clamp(16px,5vw,32px);border-radius:25px}
h1{font-size:clamp(22px,5vw,30px);line-height:1.45;margin:20px 0}p,footer{color:#506769}footer{font-size:13px;margin:16px 10px}
button{color:inherit;border:1px solid #c6d6d3;background:white;border-radius:14px;font:inherit;padding:10px 16px;cursor:pointer}
@media(hover:hover){button:hover{background:#dbf7e9;border-color:#127666}}
button:disabled{opacity:.45}button:focus-visible{outline:3px solid #ffa93e}
.primary{background:#126559;color:white;border-color:#126559}
.choice{display:flex;width:100%;margin:7px 0;align-items:center;text-align:left;gap:14px;padding:7px 15px}
.choice b{color:#137a68;background:#e6f6ed;border-radius:50%;width:28px;text-align:center}
.choice:nth-child(-n+3) b{background:#fff0dc;color:#924a1c}
.choice:nth-child(4) b{background:#eee;color:#666}
progress,canvas{width:100%;accent-color:#126559}canvas{display:block;border-radius:20px}nav{margin-top:20px}
.result{background:none;padding:0}.result p{font-size:15px;margin:12px 4px}
</style>
<main><section id="app" aria-live="polite"></section>
<footer>原创趣味自测，非官方 MBTI。A/T 为自我感受扩展维度。答案仅留在当前页面。</footer></main>
<script>
const bank = ${JSON.stringify(questions)}, profiles = ${JSON.stringify(profiles)};
const scale = ${JSON.stringify(scale)}, quick = ${quickCount};
const score = ${score.toString()};
const app = document.querySelector('#app');
const art = new Image();
art.src='data:image/webp;base64,${art}';
let count, answers;
function animal(c,id,x,y,size){
  const w=art.naturalWidth/4, h=art.naturalHeight/4;
  c.drawImage(art,Math.round(id%4*w),Math.round(Math.floor(id/4)*h),Math.floor(w),Math.floor(h),x,y,size,size);
}
function start(){
  answers='';
  app.className='';
  app.innerHTML='<canvas width="1080" height="360" aria-label="小熊猫、兔子和企鹅"></canvas>'+
    '<h1>哪只小动物最像你？</h1><p>从朋友聚会到独自旅行，按你平常的反应作答。选 1 表示非常不同意，选 7 表示非常同意。</p>'+
    '<nav><button class="primary">快测 · '+quick+' 题</button><button>完整测试 · '+bank.length+' 题</button></nav>';
  const c=app.querySelector('canvas').getContext('2d');
  c.fillStyle='#bcfbe5';c.fillRect(0,0,1080,360);
  [0,5,15].forEach((id,i)=>animal(c,id,i*350+28,20,320));
  app.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{ count=i?bank.length:quick; draw() });
}
function draw(){
  window.scrollTo(0,0);
  if(answers.length===count) return report();
  const q=bank[answers.length];
  app.className='';
  app.innerHTML='<header>第 '+q.id+' 题 / '+count+'</header><progress max="'+count+'" value="'+answers.length+'"></progress><h1>'+q.prompt+'</h1><div>'+
    scale.map((s,i)=>'<button class="choice"><b>'+(i+1)+'</b>'+s+'</button>').join('')+
    '</div><nav><button id="back">上一题</button><button id="reset">重新开始</button></nav>';
  app.querySelectorAll('.choice').forEach((b,i)=>b.onclick=()=>{answers+=String(i+1);draw()});
  app.querySelector('#back').disabled=!answers;
  app.querySelector('#back').onclick=()=>{answers=answers.slice(0,-1);draw()};
  app.querySelector('#reset').onclick=start;
}

function paint(card,r){
  const c=card.getContext('2d');
  c.scale(2,2);
  const ink='#103e36',green='#137960';
  function label(s,x,y,size,w,color=ink,weight=700,align='left'){
    c.font=weight+' '+size+'px system-ui,sans-serif';
    c.textAlign=align;c.fillStyle=color;c.fillText(s,x,y,w);
  }
  function box(x,y,w,h,rad,color){
    c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,rad);c.fill();
  }
  c.fillStyle='#bcfbe5';c.fillRect(0,0,600,760);
  if(r.sprite>=0) animal(c,r.sprite,261,19,330);
  else [0,5,11,15].forEach((id,i)=>animal(c,id,262+i%2*152,26+Math.floor(i/2)*156,150));
  label(r.type,27,137,64,235,ink,900);
  label(r.title,30,197,40,220);
  c.save();c.translate(32,225);c.rotate(-0.05);
  box(0,0,150,37,10,'#ffcc71');label(r.tag,75,26,19,136,ink,700,'center');c.restore();
  box(17,366,566,376,25,'#fffef7');
  label('“'+r.quote+'”',300,417,24,516,ink,700,'center');
  const names=[['外向','内向'],['实感','直觉'],['思考','情感'],['判断','感知'],['自信','敏感']];
  r.dimensions.forEach(({axis,left,right,preference},i)=>{
    const x=43+(i%2)*274,y=467+Math.floor(i/2)*64,w=i===4?514:240;
    const pct=Math.max(left,right);
    const name=left===right?axis[0]+' / '+axis[1]+'  平衡':preference+'   '+names[i][left>right?0:1];
    label(name,x,y,18,w-75);
    label(pct+'%',x+w,y,21,70,green,700,'right');
    box(x,y+10,w,9,5,'#e2ece7');box(x,y+10,w*pct/100,9,5,green);
  });
  [r.strength,r.blindSpot].forEach((s,i)=>{
    const y=663+i*44;
    box(42,y-22,54,30,8,'#ffebca');
    label(i?'盲点':'优势',52,y,16,36,'#874317');
    label(s,108,y,18,448,ink,500);
  });
}
function report(){
  const r=score(bank.slice(0,count),answers,profiles);
  app.className='result';
  app.innerHTML='<canvas width="1200" height="1520"></canvas><p></p><nav><button class="primary" id="save">保存 PNG</button>'+
    (count===quick?'<button id="more">继续至 '+bank.length+' 题</button>':'')+'<button id="restart">重测</button></nav>';
  const card=app.querySelector('canvas');
  card.setAttribute('aria-label',[r.type,r.title,r.quote,...r.dimensions.map(d=>d.axis+' '+d.left+'% / '+d.right+'%'),r.strength,r.blindSpot].join(' '));
  app.querySelector('p').textContent=(r.type.includes('X')?'X 表示该维度平分。':'')+r.tip+' 百分比表示本次回答的倾向。';
  paint(card,r);
  app.querySelector('#save').onclick=()=>{
    const a=document.createElement('a');a.download='personality-'+r.type+'.png';a.href=card.toDataURL();a.click();
  };
  if(count===quick) app.querySelector('#more').onclick=()=>{count=bank.length;draw()};
  app.querySelector('#restart').onclick=start;
}
art.decode().then(start).catch(()=>{app.textContent='插图加载失败，请用支持 WebP 的现代浏览器打开。'});
</script></html>`;
}
