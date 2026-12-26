import { spawn } from 'node:child_process';
import fs from 'node:fs';
export const TEMP = process.env.TEMP || '/tmp';
export const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export async function launch(url, opts={}){
  const port = opts.port || 9444;
  const prof = TEMP + '/chrome-lw-' + port + '-' + Date.now();
  const args=['--headless=new','--disable-gpu','--hide-scrollbars','--mute-audio',`--remote-debugging-port=${port}`,'--user-data-dir='+prof,'--autoplay-policy=no-user-gesture-required', url];
  const proc = spawn(CHROME, args, {stdio:'ignore'});
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  let target=null;
  for(let i=0;i<60 && !target;i++){ await sleep(200); try{ const list=await (await fetch(`http://127.0.0.1:${port}/json`)).json(); target=list.find(t=>t.type==='page'); }catch{} }
  if(!target){ proc.kill(); throw new Error('no chrome target'); }
  const ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r=>ws.addEventListener('open',r,{once:true}));
  let id=0; const pending=new Map(); const consoleMsgs=[]; const exceptions=[];
  ws.addEventListener('message',ev=>{
    const m=JSON.parse(ev.data);
    if(m.id&&pending.has(m.id)){ pending.get(m.id)(m); pending.delete(m.id); return; }
    if(m.method==='Runtime.consoleAPICalled'){ consoleMsgs.push({type:m.params.type, text:m.params.args.map(a=>a.value!==undefined?a.value:(a.description||'')).join(' ')}); }
    if(m.method==='Runtime.exceptionThrown'){ exceptions.push(m.params.exceptionDetails); }
    if(m.method==='Log.entryAdded'){ consoleMsgs.push({type:'log:'+m.params.entry.level, text:m.params.entry.text}); }
  });
  const send=(method,params={})=>new Promise(res=>{ const i=++id; pending.set(i,res); ws.send(JSON.stringify({id:i,method,params})); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride',{width:opts.width||540,height:opts.height||960,deviceScaleFactor:1,mobile:!!opts.mobile});
  await sleep(opts.wait||900);
  const evaluate=async(expr)=>{ const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true}); if(r.result?.exceptionDetails){ throw new Error('eval error: '+JSON.stringify(r.result.exceptionDetails).slice(0,400)); } return r.result?.result?.value; };
  const rect = await evaluate(`(()=>{const r=document.getElementById('stage').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};})()`);
  const toClient=(lx,ly)=>({x:rect.x+lx*rect.w/270, y:rect.y+ly*rect.h/480});
  const mouse = async(type,lx,ly,extra={})=>{ const p=toClient(lx,ly); await send('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:'left',clickCount:1,...extra}); };
  const tap = async(lx,ly)=>{ await sleep(30); await mouse('mousePressed',lx,ly); await sleep(35); await mouse('mouseReleased',lx,ly); await sleep(30); };
  // drag stroke: points [[x,y],...]; optional per-step wait
  const stroke = async(points, stepWait=12)=>{
    await mouse('mousePressed', points[0][0], points[0][1]);
    await sleep(stepWait);
    for(let i=1;i<points.length;i++){
      await mouse('mouseMoved', points[i][0], points[i][1], {buttons:1});
      await sleep(stepWait);
    }
    const last=points[points.length-1];
    await mouse('mouseReleased', last[0], last[1]);
    await sleep(20);
  };
  const screenshot = async(path)=>{ const r=await send('Page.captureScreenshot',{format:'png'}); if(r.result?.data) fs.writeFileSync(path, Buffer.from(r.result.data,'base64')); };
  const close=()=>{ try{ws.close();}catch{} proc.kill(); };
  return { send, evaluate, mouse, tap, stroke, screenshot, close, consoleMsgs, exceptions, rect, sleep, toClient };
}
