const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
require('@next/env').loadEnvConfig(process.cwd());
const {createClient}=require('@supabase/supabase-js');
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const anon=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,{auth:{persistSession:false}});
const base=process.argv[2]||'http://127.0.0.1:3030';
(async()=>{
 const email='completion-api-qa-'+randomUUID().slice(0,8)+'@example.com',password=randomUUID()+'Aa1!';
 const auth=await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'candidate'}});
 assert.ifError(auth.error); const uid=auth.data.user.id, ids=[];
 try {
  assert.ifError((await db.from('users').upsert({id:uid,email,role:'candidate',credits:5})).error);
  const login=await anon.auth.signInWithPassword({email,password});assert.ifError(login.error);
  const headers={Authorization:'Bearer '+login.data.session.access_token,'Content-Type':'application/json'};
  for(const [name,answer,voiceScore,voiceStatus,finalStatus,reason] of [
   ['explicit non-answer',"I don't know.",0,'complete','rejected','no_answers'],
   ['transcription failure','My microphone is not working.',null,'technical_error','rejected','technical_failure'],
   ['unanswered silence','',0,'complete','rejected','no_answers']
  ]) {
   const id=randomUUID(); ids.push(id);
   assert.ifError((await db.from('interviews').insert({interview_id:id,useremail:'practice@intelliinterview.local',jobposition:'Completion API QA '+name,jobdescription:'A technical interview to test server scoring.',duration:'5 mins',type:'Technical',status:'created',credit_deducted:true,questionlist:[{question:'What kind of model did you use?'}]})).error);
   assert.ifError((await db.from('candidate_coding_attempts').insert({interview_id:id,candidate_id:uid,candidate_name:'Completion API QA',questions:[],status:'passed',score:90})).error);
   const start=await fetch(base+'/api/interview/validate',{method:'POST',headers,body:JSON.stringify({interview_id:id,candidate_email:email})});
   const token=(await start.json()).sessionToken;assert(token);
   const result=await fetch(base+'/api/candidate/submit',{method:'POST',headers:{...headers,'x-interview-session-token':token},body:JSON.stringify({interview_id:id,fullname:'Completion API QA',email,question_selection:'adaptive',conversation_transcript:'AI: What kind of model did you use?'+(answer?'\nCandidate: '+answer:'')})});
   const body=await result.json();assert(result.ok,JSON.stringify(body));
   const completion=body.result.scores.completion_evaluation;
   assert.equal(completion.codingScore,90);
   assert.equal(completion.voiceScore,voiceScore);
   assert.equal(completion.voiceStatus,voiceStatus);
   assert.equal(completion.finalStatus,finalStatus);
   assert.equal(completion.reason,reason);
   assert.equal(body.result.decision,finalStatus);
   const stored=await db.from('interview_results').select('decision,scores').eq('id',body.result.id).single();assert.ifError(stored.error);
   assert.equal(stored.data.decision,finalStatus);
   assert.deepEqual(stored.data.scores.completion_evaluation,completion);
   const saved=await fetch(base+'/api/candidate/results',{headers});
   const savedBody=await saved.json();assert(saved.ok,JSON.stringify(savedBody));
   const revisited=savedBody.results.find(item=>item.id===body.result.id);
   assert.deepEqual(revisited.scores.completion_evaluation,completion);
   console.log(name,JSON.stringify(completion));
  }
 } finally {
  if(ids.length)await db.from('interviews').delete().in('interview_id',ids);
  await db.from('users').delete().eq('id',uid).eq('email',email);
  await db.auth.admin.deleteUser(uid);
 }
})().catch(error=>{console.error(error.message);process.exitCode=1});
