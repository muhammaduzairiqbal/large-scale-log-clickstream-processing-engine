import { useEffect, useRef, useState } from "react";
import { parseAssistantCommand, ASSISTANT_HELP, type Screen } from "../shared/assistant";
export interface AssistantActions {
  navigate:(s:Screen)=>void; startStream:()=>Promise<string>; stopStream:()=>Promise<string>;
  setRate:(n:number)=>Promise<string>; funnel:()=>Promise<string>; topPages:()=>Promise<string>;
  errorRate:()=>Promise<string>; slowestQuery:()=>Promise<string>; replay:(h:number)=>Promise<string>;
  alerts:()=>Promise<string>; throughput:()=>Promise<string>; sessions:()=>Promise<string>;
  storage:()=>Promise<string>; burst:(n:number)=>Promise<string>; injectSpike:()=>Promise<string>;
  resetSeed:()=>Promise<string>;
}
const NAMES:Record<Screen,string>={dashboard:"Dashboard",live:"Live Stream",ingestion:"Ingestion / Sources",
  sessions:"Sessions & Funnels",query:"Query Explorer",performance:"Performance",alerts:"Alerts",history:"History / Logs"};
interface Msg{from:"user"|"assistant";text:string}
export default function Assistant({actions}:{actions:AssistantActions}){
  const[open,setOpen]=useState(false);
  const[messages,setMessages]=useState<Msg[]>([{from:"assistant",text:"Hello! I can do every task in StreamLens — start or stop the live stream, set its rate, funnel conversion, top pages, error rate, slowest query, throughput, alerts and replay. Type or tap the microphone and speak. Say \"help\" for examples. Manual screens always work too; I am only here if you want me."}]);
  const[input,setInput]=useState("");const[listening,setListening]=useState(false);
  const[speakReplies,setSpeakReplies]=useState(true);const[busy,setBusy]=useState(false);
  const pendingRef=useRef<null|(()=>Promise<string>)>(null);
  const listRef=useRef<HTMLDivElement>(null);const recRef=useRef<any>(null);
  const voiceSupported=typeof window!=="undefined"&&("SpeechRecognition"in window||"webkitSpeechRecognition"in window);
  useEffect(()=>{listRef.current?.scrollTo({top:listRef.current.scrollHeight,behavior:"smooth"});},[messages,open]);
  function speak(text:string){if(!speakReplies||!("speechSynthesis"in window))return;window.speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance(text.replace(/Rs\s/g,"rupees "));u.rate=1.02;window.speechSynthesis.speak(u);}
  function reply(text:string){setMessages(m=>[...m,{from:"assistant",text}]);speak(text);}
  async function handle(raw:string){
    const text=raw.trim();if(!text||busy)return;
    setMessages(m=>[...m,{from:"user",text}]);setInput("");
    const cmd=parseAssistantCommand(text);
    if(pendingRef.current&&cmd.type!=="confirm-yes"&&cmd.type!=="confirm-no"){reply("Please answer yes or no to my question first.");return;}
    setBusy(true);
    try{
      switch(cmd.type){
        case "confirm-yes":if(!pendingRef.current){reply("Nothing is waiting for confirmation.");break;}
          {const fn=pendingRef.current;pendingRef.current=null;reply(await fn());}break;
        case "confirm-no":pendingRef.current=null;reply("Okay, cancelled. Nothing was changed.");break;
        case "help":reply(ASSISTANT_HELP);break;
        case "navigate":actions.navigate(cmd.screen);reply(`Opening ${NAMES[cmd.screen]}.`);break;
        case "start-stream":actions.navigate("live");reply(await actions.startStream());break;
        case "stop-stream":reply(await actions.stopStream());break;
        case "set-rate":actions.navigate("live");reply(await actions.setRate(cmd.rate));break;
        case "funnel":actions.navigate("sessions");reply(await actions.funnel());break;
        case "top-pages":reply(await actions.topPages());break;
        case "error-rate":reply(await actions.errorRate());break;
        case "slowest-query":actions.navigate("performance");reply(await actions.slowestQuery());break;
        case "alerts":actions.navigate("alerts");reply(await actions.alerts());break;
        case "throughput":actions.navigate("performance");reply(await actions.throughput());break;
        case "sessions":actions.navigate("sessions");reply(await actions.sessions());break;
        case "storage":actions.navigate("performance");reply(await actions.storage());break;
        case "replay":pendingRef.current=()=>actions.replay(cmd.hours);
          reply(`Shall I replay stored events from the last ${cmd.hours} hours back through the engine? They are cloned with new ids and marked source=replay. Say yes or no.`);break;
        case "burst":pendingRef.current=()=>actions.burst(cmd.count);
          reply(`Shall I send a burst of ${cmd.count.toLocaleString()} generated events to measure throughput? Say yes or no.`);break;
        case "inject-spike":pendingRef.current=actions.injectSpike;
          reply("Shall I inject 300 error events to test the error-spike alert? Say yes or no.");break;
        case "reset-seed":pendingRef.current=actions.resetSeed;
          reply("Shall I delete all events and reload the built-in 7-day seed data? Say yes or no.");break;
        default:reply("I only do tasks inside StreamLens — the live stream, sessions and funnels, top pages, error rate, queries, throughput, storage, alerts and replay. Say \"help\" for examples.");
      }
    }catch(e){reply(e instanceof Error?e.message:"Something went wrong doing that.");}
    finally{setBusy(false);}
  }
  function toggleListening(){
    if(!voiceSupported){reply("Voice input is not supported in this browser. Please type instead — typed chat always works. (Voice works best in Chrome.)");return;}
    if(listening){recRef.current?.stop();setListening(false);return;}
    const SR=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
    const rec=new SR();rec.lang="en-US";rec.interimResults=false;
    rec.onresult=(e:any)=>{setListening(false);void handle(e.results[0][0].transcript);};
    rec.onerror=()=>{setListening(false);reply("I could not hear that — microphone permission may be blocked. You can type instead.");};
    rec.onend=()=>setListening(false);recRef.current=rec;setListening(true);rec.start();
  }
  return(<>
    <button className="assistant-fab" onClick={()=>setOpen(o=>!o)} aria-label="Open voice and chat assistant">{open?"✕":"🎙"}<span>Assistant</span></button>
    {open&&(<div className="assistant-panel" role="dialog" aria-label="Voice and chat assistant">
      <div className="assistant-head"><div><strong>Stream Assistant</strong><small>Manual or assistant — your choice, every screen</small></div>
        <label className="speak-toggle"><input type="checkbox" checked={speakReplies} onChange={e=>setSpeakReplies(e.target.checked)}/> Voice replies</label></div>
      <div className="assistant-messages" ref={listRef}>{messages.map((m,i)=><div key={i} className={`msg ${m.from}`}>{m.text}</div>)}{busy&&<div className="msg assistant">Working…</div>}</div>
      <div className="assistant-quick">{["Start the stream","Funnel conversion","Top pages","Error rate","Help"].map(q=><button key={q} onClick={()=>void handle(q)}>{q}</button>)}</div>
      <div className="assistant-input">
        <button className={listening?"mic listening":"mic"} onClick={toggleListening} aria-label="Speak to the assistant">{listening?"●":"🎙"}</button>
        <input value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")void handle(input);}}
          placeholder={listening?"Listening… speak now":"Type a task, e.g. start the stream"}/>
        <button className="btn primary" onClick={()=>void handle(input)} disabled={busy}>Send</button>
      </div>
      <small className="assistant-note">Voice uses your browser's speech recognition (best in Chrome, needs microphone permission). Typed chat always works. I ask before replaying, bursting, injecting errors or resetting data.</small>
    </div>)}
  </>);
}
