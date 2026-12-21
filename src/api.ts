export async function api<T>(path:string,options?:RequestInit):Promise<T>{
  const res=await fetch(path,{headers:{"Content-Type":"application/json"},...options});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error((data as {error?:string}).error||`Request failed (${res.status})`);
  return data as T;
}
export const post=<T,>(path:string,body:unknown={})=>api<T>(path,{method:"POST",body:JSON.stringify(body)});
export const fmtNum=(n:number)=>Math.round(n).toLocaleString("en-PK");
export const fmtRs=(n:number)=>"Rs "+Math.round(n).toLocaleString("en-PK");
export const fmtBytes=(n:number)=>n>1048576?(n/1048576).toFixed(2)+" MB":n>1024?(n/1024).toFixed(1)+" KB":n+" B";
export function fileToBase64(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(",")[1]||"");
    reader.onerror=()=>reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}
