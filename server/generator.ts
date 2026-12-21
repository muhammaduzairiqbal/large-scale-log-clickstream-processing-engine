// Deterministic clickstream/log generator (seeded RNG) for historical seed,
// the live simulator, bursts and error-spike injection.
export interface RawEvent{event_id:string;ts:number;user_id:string;type:string;topic:string;
  page:string;device:string;city:string;status:number;latency_ms:number;value:number;source:string}
export function rng(seed:number){let s=seed>>>0;return()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296;};}
export const PAGES=["/home","/products","/product/shoes","/product/phone","/product/laptop","/product/watch",
  "/search","/cart","/checkout","/offers","/blog","/support"];
export const CITIES=["Karachi","Lahore","Islamabad","Faisalabad","Rawalpindi","Multan","Peshawar","Quetta"];
export const DEVICES=["mobile","desktop","tablet"];
let counter=0;
export function makeId(prefix:string){return `${prefix}-${Date.now().toString(36)}-${(++counter).toString(36)}-${Math.floor(Math.random()*1e9).toString(36)}`;}
const pick=<T,>(r:()=>number,a:T[])=>a[Math.floor(r()*a.length)];
// One user journey: page views -> product view -> maybe cart -> checkout -> purchase,
// with occasional search, api_log and error events interleaved.
export function journey(r:()=>number,startTs:number,user:string,source:string,errorBoost=0):RawEvent[]{
  const device=r()<0.62?"mobile":r()<0.85?"desktop":"tablet";const city=pick(r,CITIES);
  const out:RawEvent[]=[];let t=startTs;
  const push=(type:string,page:string,extra:Partial<RawEvent>={})=>{
    t+=Math.floor(4000+r()*90000);
    out.push({event_id:makeId(source),ts:t,user_id:user,type,
      topic:type==="error"?"errors":type==="api_log"?"logs":"clickstream",page,device,city,
      status:type==="error"?pick(r,[500,502,503,404]):200,
      latency_ms:Math.round(20+r()*380+(type==="error"?r()*900:0)),value:0,source,...extra});};
  push("page_view","/home");
  if(r()<0.45)push("search","/search");
  const views=1+Math.floor(r()*3);
  for(let i=0;i<views;i++){push("page_view",pick(r,PAGES.slice(0,6)));
    if(r()<0.75)push("product_view",pick(r,PAGES.slice(2,6)));}
  if(r()<0.30+errorBoost)push("api_log","/api/products");
  if(r()<0.06+errorBoost)push("error",pick(r,PAGES));
  if(r()<0.52){push("add_to_cart","/cart");
    if(r()<0.68){push("checkout_start","/checkout");
      if(r()<0.72)push("purchase","/checkout",{value:Math.round(1500+r()*85000)});}}
  if(r()<0.25)push("page_view",pick(r,["/offers","/blog","/support"]));
  return out;
}
// Historical seed: 7 days of journeys, busier in the evening, one error-spike
// hour yesterday so the Alerts screen has a real incident to show.
export function historicalEvents(now=Date.now()):RawEvent[]{
  const r=rng(20261222);const out:RawEvent[]=[];const day=86400000;
  for(let d=9;d>=0;d--){
    const sessions=d===0?520:d>6?300+Math.floor(r()*80):560+Math.floor(r()*160);
    for(let i=0;i<sessions;i++){
      const hourBias=r();const hour=hourBias<0.55?17+Math.floor(r()*6):8+Math.floor(r()*10);
      const base=new Date(now-d*day);base.setHours(hour,Math.floor(r()*60),0,0);
      let start=base.getTime();
      if(start>now-120000)start-=day; // today's later hours belong to yesterday
      out.push(...journey(r,start,`user-${1+Math.floor(r()*900)}`,"seed"));
    }
  }
  // recent activity so "last hour" counters are alive on first load
  for(let i=0;i<70;i++){
    out.push(...journey(r,now-Math.floor(r()*55*60000),`user-${1+Math.floor(r()*900)}`,"seed"));
  }
  // error spike: yesterday 20:00-21:00 local, many failing checkouts
  const spikeBase=new Date(now-day);spikeBase.setHours(20,0,0,0);
  const spikeStart=spikeBase.getTime();
  for(let i=0;i<220;i++){
    out.push({event_id:makeId("seed"),ts:spikeStart+Math.floor(r()*3600000),
      user_id:`user-${1+Math.floor(r()*900)}`,type:"error",topic:"errors",page:"/checkout",
      device:pick(r,DEVICES),city:pick(r,CITIES),status:pick(r,[500,502,503]),
      latency_ms:Math.round(800+r()*2400),value:0,source:"seed"});
  }
  return out.filter(e=>e.ts<=now).sort((a,b)=>a.ts-b.ts);
}
export function liveBatch(ratePerSec:number,seconds:number,errorBoost=0):RawEvent[]{
  const r=Math.random;const target=Math.max(1,Math.round(ratePerSec*seconds));const out:RawEvent[]=[];
  while(out.length<target){
    const evs=journey(r,Date.now()-Math.floor(r()*2000),`user-${1+Math.floor(r()*900)}`,"live",errorBoost);
    for(const e of evs){e.ts=Date.now()-Math.floor(r()*1500);out.push(e);if(out.length>=target)break;}
  }
  return out.slice(0,target);
}
