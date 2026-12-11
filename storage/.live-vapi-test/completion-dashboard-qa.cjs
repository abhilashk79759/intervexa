const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright-core');
const req=require('node:module').createRequire(process.cwd()+'/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db=req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const base='http://127.0.0.1:3026';
(async()=>{
 const email='completion-qa-'+randomUUID().slice(0,8)+'@example.com',password=randomUUID()+'Aa1!';
 const auth=await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'candidate',full_name:'Completion QA'}});
 assert.ifError(auth.error);
 const uid=auth.data.user.id, interviews=[], rows=[];
 let browser;
 try {
  assert.ifError((await db.from('users').upsert({id:uid,email,role:'candidate',credits:5})).error);
  for(const [codingScore,voiceScore,voiceStatus,finalStatus,overallScore] of [[90,92,'complete','selected',91],[95,0,'complete','rejected',47.5],[90,null,'technical_error','pending',null]]) {
   const interview_id=randomUUID(), id=randomUUID();
   interviews.push(interview_id); rows.push({id,finalStatus,overallScore});
   assert.ifError((await db.from('interviews').insert({interview_id,useremail:'practice@intelliinterview.local',jobposition:'Completion dashboard QA '+finalStatus,jobdescription:'Completion layout fixture',duration:'5 mins',type:'Technical',status:'completed',credit_deducted:true,questionlist:[]})).error);
   assert.ifError((await db.from('candidate_coding_attempts').insert({interview_id,candidate_id:uid,candidate_name:'Completion QA',questions:[],status:'passed',score:codingScore})).error);
   assert.ifError((await db.from('interview_results').insert({id,interview_id,fullname:'Completion QA',email,decision:finalStatus==='pending'?'re-evaluate':finalStatus,scores:{overall:0,completion_evaluation:{codingScore,voiceScore,voiceStatus,overallScore,finalStatus}},recommendations:'Completion fixture.'})).error);
  }
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:'no-preference'});
  await page.addInitScript(()=>{
   window.celebrationWrites=0;
   const original=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){if(key.startsWith('interview-selection-v1:'))window.celebrationWrites++;return original.call(this,key,value);};
  });
  await page.goto(base+'/login');
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('Email Address').fill(email);
  await dialog.getByLabel('Password',{exact:true}).fill(password);
  await dialog.getByRole('button',{name:'Sign In',exact:true}).click();
  await page.waitForURL('**/candidate');
  for(const row of rows) {
   await page.goto(base+'/evaluation?id='+row.id+'&completed=1');
   await page.getByRole('heading',{name:'Interview Completed'}).waitFor();
   await page.getByRole('heading',{name:'Coding Round Evaluation'}).waitFor();
   await page.getByRole('heading',{name:'Interview Evaluation',exact:true}).waitFor();
   const summary=page.getByRole('region',{name:'Overall Evaluation Summary'});
   await summary.locator('.completion-status').getByText(new RegExp('^'+row.finalStatus+'$','i')).waitFor();
   const graph=summary.getByRole('img');
   assert.match(await graph.getAttribute('aria-label'),row.overallScore===null?/Evaluation Pending/:new RegExp(String(row.overallScore)));
   assert.equal(await page.getByRole('link',{name:'View Evaluation'}).getAttribute('href'),'/evaluation?id='+row.id);
   assert.equal(await page.getByRole('link',{name:'Return to Dashboard'}).getAttribute('href'),'/candidate');
   if(row.finalStatus==='selected') {
    await page.waitForFunction(()=>window.celebrationWrites===1);
    await page.screenshot({path:__dirname+'/completion-selected.png',fullPage:true});
    await page.reload();
    await page.getByRole('heading',{name:'Interview Completed'}).waitFor();
    assert.equal(await page.evaluate(()=>window.celebrationWrites),0);
    await page.getByRole('link',{name:'View Evaluation'}).click();
    await page.getByRole('heading',{name:'Evaluation',exact:true}).waitFor();
   } else assert.equal(await page.evaluate(()=>window.celebrationWrites),0);
   if(row.finalStatus==='pending') {
    await page.getByText('Technical Error',{exact:true}).first().waitFor();
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:__dirname+'/completion-mobile.png',fullPage:true});
    await page.setViewportSize({width:1280,height:900});
   }
   console.log(row.finalStatus+' dashboard, graph, actions, celebration and refresh verified');
  }
 } finally {
  if(browser)await browser.close();
  await db.from('interviews').delete().in('interview_id',interviews);
  await db.from('users').delete().eq('id',uid).eq('email',email);
  await db.auth.admin.deleteUser(uid);
 }
})().catch(error=>{console.error(error.message);process.exitCode=1});


