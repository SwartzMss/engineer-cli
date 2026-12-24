import { readFile } from "node:fs/promises";
import { vehicle } from "./garage.mjs";

const esc = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const ink = "#102c32";
const muted = "#506d71";
const axes = ["交付","持续","优化","质量","评审","跨仓"];
const text = (x,y,value,size=22,color=ink,weight=500,anchor="start") =>
  `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${esc(value)}</text>`;

function radar(values, accent) {
  function point(i,r) {
    const a = i*Math.PI/3;
    return [208+Math.sin(a)*r, 885-Math.cos(a)*r];
  }
  const polygon = data => data.map((n,i)=>point(i,n)).join(" ");
  return [24,48,72,96].map(r=>`<polygon points="${polygon(axes.map(()=>r))}" stroke="#b6c8cc" fill="none"/>`).join("") +
    axes.map((name,i)=>{
      const [x,y] = point(i,133);
      const [u,v] = point(i,96);
      return `<path d="M208 885L${u} ${v}" stroke="#b6c8cc"/>`+
        text(x,y+6,name,20,"#34485a",500,"middle");
    }).join("") +
    `<polygon points="${polygon(values.map(n=>.96*n))}" fill="${accent}" fill-opacity=".27" stroke="${accent}" stroke-width="3"/>`+
    values.map((n,i)=>{const [x,y]=point(i,.96*n);return `<circle cx="${x}" cy="${y}" r="4" fill="${accent}"/>`;}).join("");
}

export async function motorSvg(recap, id, { safe=false, sample=false }={}) {
  const {car, score, axes:values, plate, distance} = vehicle(recap,id);
  const art = await readFile(new URL("../../assets/leapmotor/"+car.id+".jpg", import.meta.url),"base64");
  const year = String(recap.meta?.period?.until ?? "").match(/^\d{4}/)?.[0] ?? "";
  const driver = sample ? "模拟数据" : safe ? "匿名工程师" :
    Array.from(String(recap.meta?.user?.displayName || "工程师").replace(/[\x00-\x1f]/g,"")).slice(0,10).join("");
  const s = recap.summary ?? {};
  const stats = [["提交",s.totalCommits],["活跃日",s.activeDays],["评审",s.reviewsGiven],["参与仓库",s.reposCount]];
  const accent = car.accent;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="800" height="1180" viewBox="0 0 800 1180" font-family="Arial, Noto Sans CJK SC, Microsoft YaHei, sans-serif">
  <title>零跑 ${car.model} · 年度座驾</title>
  <rect width="800" height="1180" fill="white"/>
  <rect x="10" y="10" width="780" height="1160" rx="48" fill="none" stroke="${accent}" stroke-opacity=".22" stroke-width="12"/>
  <rect x="40" y="34" width="370" height="50" rx="25" fill="${accent}" fill-opacity=".09"/>
  ${text(62,67,"LEAPMOTOR   /   MINI GARAGE",20,accent,800)}
  ${text(752,68,year+"  年度座驾    "+car.number+" / 12",21,ink,600,"end")}

  ${text(44,198,car.model,car.id==="lafa5"?84:105,accent,800)}
  ${text(752,160,car.role,37,ink,700,"end")}
  ${text(752,201,driver+"  /  "+car.paint,22,muted,500,"end")}
  <image x="126" y="210" width="548" height="354" xlink:href="data:image/jpeg;base64,${art}"/>
  <g transform="translate(-48 0)" fill="#ffcb57">
    <path d="M128 280Q132 314 159 317Q131 321 128 353Q124 320 97 317Q125 314 128 280Z"/>
    <path transform="translate(124 0)" d="M661 402Q664 426 685 430Q664 434 661 458Q658 434 637 430Q658 426 661 402Z"/>
  </g>
  <path transform="translate(60 0)" fill="#ff96a7" d="M650 307C598 279 631 248 649 271C666 245 703 275 650 307Z"/>
  <circle cx="120" cy="268" r="8" fill="${accent}" opacity=".5"/>
  <circle cx="700" cy="393" r="9" fill="${accent}" opacity=".45"/>
  <circle cx="99" cy="457" r="11" fill="#ffc9bc"/>
  <rect x="48" y="575" width="194" height="42" rx="21" fill="${accent}"/>
  ${text(145,603,plate,20,"#ffffff",700,"middle")}
  ${text(400,604,car.body,24,accent,700,"middle")}
  ${text(752,604,"风格契合度   "+score+"%",23,accent,700,"end")}
  <path d="M384 638L400 619L416 638" fill="${accent}" fill-opacity=".09"/>
  <rect x="72" y="638" width="656" height="60" rx="30" fill="${accent}" fill-opacity=".09"/>
  ${text(400,677,car.quote,26,accent,700,"middle")}
  <rect x="32" y="716" width="736" height="432" rx="38" fill="${accent}" fill-opacity=".065"/>
  ${radar(values, accent)}
  ${text(408,775,"年度趣味里程",21,muted)}
  ${text(406,841,distance.toLocaleString("en-US")+" km",46,accent,700)}
  ${text(408,891,"主题配置  /  "+car.perk,24,ink,600)}
  ${stats.map(([k,n],i)=>text(408+(i%2)*163,941+Math.floor(i/2)*46,k+"  "+(n??"—"),20,ink)).join("")}
  <path d="M56 1052H744" stroke="#b6c8cc"/>
  ${text(56,1090,"趣味换算    每次提交 2 km   ·   每次评审 5 km   ·   每个已解决问题 10 km",19,muted)}
  ${text(56,1128,"工程复盘纪念卡    /    非官方概念插画，里程与雷达图仅供娱乐",17,muted)}
  </svg>`;
}

// Embed rendered SVGs only. The underlying recap, identities and raw events stay local.
export function motorHtml(cards) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>年度座驾 · 零跑工程师纪念卡</title>
  <style>*{box-sizing:border-box}body{margin:0;background:#e7efee;color:#123338;font:16px system-ui,sans-serif}
  main{max-width:660px;margin:auto;padding:14px}article{border-radius:18px;overflow:hidden;box-shadow:0 12px 36px #13333118}
  svg{width:100%;height:auto;display:block}nav{display:flex;gap:6px;align-items:center;margin:0 0 12px;flex-wrap:wrap}
  select,button{border:none;border-radius:10px;padding:10px 12px;font:inherit;font-size:14px;background:white;color:inherit;cursor:pointer}
  select{flex:1;min-width:90px}button:last-child{background:#10383a;color:white}p{font-size:13px;line-height:1.6}</style>
  <main><nav><select aria-label="车型">${cards.map(({model},i)=>`<option value="${i}">零跑 ${model}</option>`).join("")}</select>
  <button onclick="save(false)">下载 SVG</button><button onclick="save(true)">保存 PNG</button></nav>
  ${cards.map(({svg},i)=>`<article ${i?"hidden":""}>${svg}</article>`).join("")}
  <p>${cards.length>1?"全系预览采用模拟数据。":"本卡由本地汇总数据生成。"}雷达图按工程活动换算，缺少的指标按零绘制。车型、颜色和虚拟车牌仅作纪念。</p></main>
  <script>
  const menu=document.querySelector("select"), pages=[...document.querySelectorAll("article")];
  menu.onchange=()=>pages.forEach((page,i)=>page.hidden=i!==menu.selectedIndex);
  function save(png){
    const svg=pages[menu.selectedIndex].querySelector("svg");
    const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:"image/svg+xml;charset=utf-8"}));
    function download(href,ext){const a=document.createElement("a");a.download=menu.selectedOptions[0].text+ext;a.href=href;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
    if(!png)return download(url,".svg");
    const img=new Image();
    img.onload=()=>{const c=document.createElement("canvas");c.width=1600;c.height=2360;c.getContext("2d").drawImage(img,0,0,c.width,c.height);download(c.toDataURL("image/png"),".png")};
    img.onerror=()=>{URL.revokeObjectURL(url);alert("PNG 导出失败，请下载 SVG")};img.src=url;
  }</script></html>`;
}
