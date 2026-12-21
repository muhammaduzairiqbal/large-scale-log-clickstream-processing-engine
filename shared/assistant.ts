// Rule-based assistant parser shared by UI and tests. No external AI service.
export type Screen="dashboard"|"live"|"ingestion"|"sessions"|"query"|"performance"|"alerts"|"history";
export type Command=
 |{type:"help"}|{type:"confirm-yes"}|{type:"confirm-no"}|{type:"off-topic"}
 |{type:"navigate";screen:Screen}|{type:"start-stream"}|{type:"stop-stream"}
 |{type:"set-rate";rate:number}|{type:"funnel"}|{type:"top-pages"}|{type:"error-rate"}
 |{type:"slowest-query"}|{type:"replay";hours:number}|{type:"alerts"}|{type:"throughput"}
 |{type:"sessions"}|{type:"storage"}|{type:"burst";count:number}|{type:"inject-spike"}
 |{type:"reset-seed"};
export function parseAssistantCommand(raw:string):Command{
  const t=" "+raw.toLowerCase().replace(/[?.!,]/g," ").replace(/\s+/g," ").trim()+" ";
  if(/^\s*(yes|yeah|confirm|do it|ok|okay|sure)\s*$/.test(t))return{type:"confirm-yes"};
  if(/^\s*(no|nope|cancel|don't|do not)\s*$/.test(t))return{type:"confirm-no"};
  if(/\b(help|what can you do|examples)\b/.test(t))return{type:"help"};
  if(/\b(weather|joke|poem|song|movie|cricket|football|politics|recipe|homework|essay|translate|news|stock price)\b/.test(t))
    return{type:"off-topic"};
  const num=t.match(/(\d[\d,]*)/);const n=num?Number(num[1].replace(/,/g,"")):0;
  if(/\b(stop|pause|halt)\b.*\b(stream|live|simulation)\b/.test(t)||/\bstop the stream\b/.test(t))return{type:"stop-stream"};
  if(/\b(start|begin|run|resume)\b.*\b(stream|live|simulation)\b/.test(t))return{type:"start-stream"};
  if(/\b(rate|speed)\b/.test(t)&&n>0)return{type:"set-rate",rate:Math.min(1000,Math.max(1,n))};
  if(/\b(set|change)\b.*\b\d+\b.*\b(per second|eps|events)\b/.test(t)&&n>0)return{type:"set-rate",rate:Math.min(1000,n)};
  if(/\breplay\b/.test(t))return{type:"replay",hours:/\bday\b/.test(t)?24:n>0&&n<=720?n:24};
  if(/\b(burst|flood|load test)\b/.test(t))return{type:"burst",count:n>=100?Math.min(50000,n):5000};
  if(/\b(inject|simulate|create)\b.*\b(error|spike)\b/.test(t)||/\berror spike\b/.test(t))return{type:"inject-spike"};
  if(/\b(reset|reload|restore)\b.*\b(seed|sample|data)\b/.test(t))return{type:"reset-seed"};
  if(/\b(funnel|conversion|convert|drop ?out|drop ?off)\b/.test(t))return{type:"funnel"};
  if(/\b(top|best|popular|most visited)\b.*\b(page|pages)\b/.test(t)||/\btop pages\b/.test(t))return{type:"top-pages"};
  if(/\b(error rate|errors|failing|failure rate)\b/.test(t))return{type:"error-rate"};
  if(/\b(slowest|slow)\b.*\b(query|queries)\b/.test(t))return{type:"slowest-query"};
  if(/\b(alert|alerts|incident|warning)\b/.test(t))return{type:"alerts"};
  if(/\b(throughput|events per second|eps|how fast|processing speed)\b/.test(t))return{type:"throughput"};
  if(/\b(session|sessions|visitors|users)\b/.test(t))return{type:"sessions"};
  if(/\b(storage|disk|size|retention|how much space)\b/.test(t))return{type:"storage"};
  const nav:[RegExp,Screen][]=[[/\b(dashboard|overview|home)\b/,"dashboard"],
    [/\b(live stream|live|stream)\b/,"live"],[/\b(ingestion|sources|upload|ingest)\b/,"ingestion"],
    [/\b(sessions|funnels)\b/,"sessions"],[/\b(query explorer|query|explorer)\b/,"query"],
    [/\b(performance|latency)\b/,"performance"],[/\b(alerts)\b/,"alerts"],
    [/\b(history|logs|event log)\b/,"history"]];
  if(/\b(open|go to|show|take me)\b/.test(t))for(const[re,s]of nav)if(re.test(t))return{type:"navigate",screen:s};
  return{type:"off-topic"};
}
export const ASSISTANT_HELP=`I can do every task in StreamLens. Try: "Start the stream", "Stop the stream", "Set rate to 200", "What is the funnel conversion?", "Top pages", "What is the error rate?", "Slowest query", "Throughput", "How many sessions?", "Storage size", "Show alerts", "Send a burst of 5000", "Inject an error spike", "Replay last 24 hours", or "Open performance". I ask for confirmation before replaying, bursting, injecting errors or resetting data. Manual controls always work too.`;
