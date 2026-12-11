const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');
const load = require('node:module').createRequire(process.cwd() + '/package.json');
load('@next/env').loadEnvConfig(process.cwd());
const { createClient } = load('@supabase/supabase-js');
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
const base = 'http://127.0.0.1:3023';
(async () => {
  const email = 'coding-staff-qa-' + randomUUID().slice(0,10) + '@example.com', password = randomUUID() + '!A2';
  const auth = await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'recruiter',full_name:'Recruiter QA'}});
  assert.ifError(auth.error);
  const uid = auth.data.user.id;
  const ownId = randomUUID(), otherId = randomUUID();
  let browser;
  try {
    assert.ifError((await db.from('users').upsert({id:uid,email,role:'recruiter',credits:5})).error);
    for (const [interview_id,useremail] of [[ownId,email],[otherId,'unrelated-owner@example.com']]) {
      assert.ifError((await db.from('interviews').insert({interview_id,useremail,jobposition:'Coding access QA',jobdescription:'Access regression fixture.',duration:'5 mins',type:'Technical',status:'created',credit_deducted:true,coding_enabled:false,questionlist:[{question:'Explain binary search.'}]})).error);
    }
    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {auth:{persistSession:false}});
    const {data,error} = await anon.auth.signInWithPassword({email,password});
    assert.ifError(error);
    const headers = {Authorization:'Bearer '+data.session.access_token,'Content-Type':'application/json'};
    const practice = await fetch(base+'/api/interview/practice').then(r=>r.json());
    for(const [label,id,wanted] of [['practice',practice.interviewId,200],['owned',ownId,200],['unrelated',otherId,403]]){
      const response = await fetch(base+'/api/coding/eligibility?interviewId='+id,{headers});
      assert.equal(response.status,wanted,label+' '+(response.ok?'':(await response.json()).error));
      console.log(label+' Coding Round => '+response.status);
    }
    const validate = (id) => fetch(base+'/api/interview/validate',{method:'POST',headers,body:JSON.stringify({interview_id:id,candidate_email:email})});
    const unqualified = await validate(ownId);
    assert.equal(unqualified.status,403);
    assert.match((await unqualified.json()).error,/70%/);
    assert.ifError((await db.from('candidate_coding_attempts').insert({interview_id:ownId,candidate_id:uid,candidate_name:'Recruiter QA',questions:[],status:'passed',score:70})).error);
    const qualified = await validate(ownId);
    assert.equal(qualified.status,200);
    assert.equal(Boolean((await qualified.json()).sessionToken),true);
    console.log('Voice validation still denied before passing and issued a session at 70%.');
    browser = await chromium.launch({channel:'chrome'});
    const page = await browser.newPage();
    await page.goto(base+'/login?role=recruiter');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email Address').fill(email);
    await dialog.getByLabel('Password',{exact:true}).fill(password);
    await dialog.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.waitForURL('**/recruiter**',{timeout:30000});
    await page.goto(base+'/interview/'+practice.interviewId);
    await page.getByRole('button',{name:'Begin Coding Round'}).waitFor({timeout:25000});
    console.log('Signed-in recruiter browser reached the practice candidate form.');
  } finally {
    if (browser) await browser.close();
    await db.from('interviews').delete().in('interview_id',[ownId,otherId]);
    await db.from('users').delete().eq('id',uid).eq('email',email);
    await db.auth.admin.deleteUser(uid);
  }
})().catch(error=>{console.error(error.message);process.exitCode=1});
