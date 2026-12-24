import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fleet } from "./lib/garage.mjs";
import { motorSvg, motorHtml } from "./lib/motor-card.mjs";

const dir=resolve(process.argv[2] || ".wrapped/leapmotor");
await mkdir(dir,{recursive:true});
const cards=[];
for (const [i,car] of fleet.entries()) {
  const k = (i*7+4)%12;
  const totals = 128+24*k;
  const counts = {feat:32+i*2,fix:16+3*k,refactor:22+2*i,test:15+2*k,perf:9+2*i};
  const summary = {totalCommits:totals,activeDays:64+7*i,reviewsGiven:24+4*k,
    reposCount:4+i%8,issuesResolved:9+2*i,highSeverityIssuesResolved:1+i%4,mrsMerged:58+5*k};
  const style = {avgCommitLines:52};
  for(const trait of [car.first,car.second]){
    if(trait==="balance"){counts.feat=counts.test=Math.ceil(totals*.27);summary.activeDays=138;summary.mrsMerged=110;}
    if(trait==="small") style.avgCommitLines=32;
    if(trait==="days") summary.activeDays=136;
    if(trait==="features") counts.feat=Math.ceil(totals*.28);
    if(trait==="repos" || trait==="team") summary.reposCount=11;
    if(trait==="merge") summary.mrsMerged=115;
    if(trait==="review" || trait==="team") summary.reviewsGiven=74;
    if(trait==="high") summary.highSeverityIssuesResolved=5;
    if(Object.hasOwn(counts,trait)) counts[trait]=Math.ceil(totals*.27);
  }
  style.commitKeywords=Object.entries(counts).map(([key,count])=>({key,count}));
  const recap={meta:{period:{until:"2026-12-31"}}, summary, codeStyle:style};
  const svg=await motorSvg(recap,car.id,{sample:true});
  cards.push({model:car.model,svg});
  await writeFile(join(dir,car.id+".svg"),svg);
}
await writeFile(join(dir,"index.html"),motorHtml(cards));
