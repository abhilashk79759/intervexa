(async()=>{
const fs=require('fs'), req=require('node:module').createRequire(process.cwd()+'/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db=req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const id=require('crypto').randomUUID(), base='http://127.0.0.1:3017';
const {chromium}=require('playwright-core');
const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
try{
const result=await db.from('interviews').insert({interview_id:id,useremail:'practice@intelliinterview.local',jobposition:'Live Vapi Verification (Test)',jobdescription:'Test interview for basic software engineering.',duration:'5 mins',type:'Technical',status:'created',credit_deducted:true,coding_enabled:false,questionlist:[{id:'q-1',question:'How does binary search work, and what is its time complexity?'}]});
if(result.error)throw Error(result.error.code+' '+result.error.message);
console.log('Test interview',id);fs.writeFileSync(__dirname+'/last-id.txt',id);
const p=await browser.newPage({permissions:['microphone']});
await p.addInitScript(()=>{
 let c,d;
 navigator.mediaDevices.getUserMedia=async()=>{if(!c){c=new AudioContext();d=c.createMediaStreamDestination();} await c.resume();return new MediaStream([d.stream.getAudioTracks()[0].clone()]);};
 window.voice=async(w)=>{const a=await c.decodeAudioData(Uint8Array.from(atob(w),b=>b.charCodeAt(0)).buffer);const s=c.createBufferSource();s.buffer=a;s.connect(d);return new Promise(r=>{s.onended=r;s.start();});};
});
const lat=[];let prompt='';
p.on('console',async m=>{
 const t=m.text();
 if(/PROVIDER_CONNECTED|CANDIDATE_TURN_COMPLETED|Fatal|Startup Result|lost|permission/i.test(t)&&m.type()!=='debug')console.log(t.slice(0,300));
 if(t.startsWith('[AI_RESPONSE_STARTED]')){
  const d=await m.args()[1]?.jsonValue().catch(()=>null);
  if(d?.responseLatencyMs!=null){lat.push(d.responseLatencyMs);console.log('Latency ms',d.responseLatencyMs);}
  else if(d?.text){prompt=d.text;console.log('Interviewer:',prompt);}
 }
});
p.on('response',async r=>{const u=new URL(r.url());if(/\/call\/web|\/interview\/(validate|save-turn|analyze-answer)|\/candidate\/submit/.test(u.pathname)){console.log(r.status(),u.pathname);if(r.status()>=400){const b=await r.json().catch(()=>({}));console.log(String(b.message||b.error||'').slice(0,240));}}});
const inspect=async()=>{const t=await db.from('interview_transcripts').select('speaker,transcript').eq('interview_id',id);const r=await db.from('interview_results').select('id,scores').eq('interview_id',id);console.log(JSON.stringify({lat,turns:t.data?.map(x=>[x.speaker,x.transcript?.length]),turnError:t.error?.message,reports:r.data?.map(x=>[x.id,!!x.scores?.final_report]),reportError:r.error?.message}));};
try{
 await p.goto(`${base}/interview/${id}`,{timeout:90000});
 await p.getByPlaceholder('e.g. Abhilash K').fill('Vapi Tester',{timeout:60000});
 await p.getByRole('button',{name:'Test Mic',exact:true}).click();
 await p.getByRole('checkbox').check();
 const say=(name)=>p.evaluate(w=>window.voice(w),fs.readFileSync(`${__dirname}/${name}.wav`,'base64'));
 await say('mic');
 await p.getByRole('button',{name:'Begin Voice Interview'}).click();
 const listening=p.getByText('Listening to candidate...',{exact:true});
 const done=p.getByRole('heading',{name:'Interview Completed',exact:true});
 for(let i=0;i<7;i++){
  if(await Promise.race([listening.waitFor({timeout:45000}).then(()=>true),done.waitFor({timeout:45000}).then(()=>false)])===false)break;
  await say(!i?'intro':/binary|algorithm|complexity|sorted/i.test(prompt)?'binary':'follow');
  await listening.waitFor({state:'hidden',timeout:12000});
 }
 console.log('Completion screen',await done.isVisible());await inspect();
 await p.reload({timeout:90000});
 await p.waitForLoadState('networkidle',{timeout:20000}).catch(()=>{});
 console.log('Completion after refresh',await done.isVisible());
 const t=await p.request.get(`${base}/api/interview/save-turn?interview_id=${id}`);console.log('Refreshed transcripts',t.status(),(await t.json().catch(()=>({}))).turns?.length);
 await inspect();
}catch(e){console.log('UI state:',(await p.locator('body').innerText().catch(()=> '')).slice(0,1700));await inspect();throw e;}
}finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
