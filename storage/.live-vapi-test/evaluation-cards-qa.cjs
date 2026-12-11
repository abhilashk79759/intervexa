const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');
const req = require('node:module').createRequire(process.cwd() + '/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db = req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const base = 'http://127.0.0.1:3024';
(async () => {
const email='evaluation-ui-qa-'+randomUUID().slice(0,8)+'@example.com', password=randomUUID()+'Aa1!';
const auth=await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'candidate',full_name:'Evaluation QA'}});
assert.ifError(auth.error);
const uid=auth.data.user.id, ids=[], resultIds=[];
let browser;
try {
assert.ifError((await db.from('users').upsert({id:uid,email,role:'candidate',credits:5})).error);
for (const strict of [{status:'complete',total_score:82,strengths:['Clear technical explanation.'],improvement_recommendations:[]},{status:'unavailable',total_score:null}]) {
 const interview_id=randomUUID(); ids.push(interview_id);
 const id=randomUUID(); resultIds.push(id);
 assert.ifError((await db.from('interviews').insert({interview_id,useremail:'practice@intelliinterview.local',jobposition:'Evaluation QA '+strict.status,jobdescription:'Evaluation UI fixture',duration:'5 mins',type:'Technical',status:'completed',credit_deducted:true,coding_enabled:false,questionlist:[]})).error);
 assert.ifError((await db.from('candidate_coding_attempts').insert({interview_id,candidate_id:uid,candidate_name:'Evaluation QA',questions:[],status:'passed',score:73.75})).error);
 assert.ifError((await db.from('interview_results').insert({id,interview_id,fullname:'Evaluation QA',email,scores:{overall:0,random_forest_score:3,strict_evaluation:strict},recommendations:'Interview feedback fixture.',decision:'re-evaluate'})).error);
}
browser=await chromium.launch({channel:'chrome'});
const page=await browser.newPage();
await page.goto(base+'/login');
const dialog=page.getByRole('dialog');
await dialog.getByLabel('Email Address').fill(email);
await dialog.getByLabel('Password',{exact:true}).fill(password);
await dialog.getByRole('button',{name:'Sign In',exact:true}).click();
await page.waitForURL('**/candidate',{timeout:30000});
for (const [i, label] of [[0,'82%'],[1,'Unavailable']]) {
 await page.goto(base+'/evaluation?id='+resultIds[i]);
 const coding=page.getByRole('region',{name:'Coding Evaluation',exact:true});
 const voice=page.getByRole('region',{name:'Interview Evaluation',exact:true});
 await coding.getByText('73.75%',{exact:true}).waitFor();
 await voice.getByText(label,{exact:true}).waitFor();
 assert.equal(await page.getByText(/Random Forest/i).count(),0);
 if(i===1) assert.equal(await page.getByText('0%',{exact:true}).count(),0);
 console.log('Coding 73.75%; interview '+label+'; legacy ML card absent.');
}
} finally {
 if(browser) await browser.close();
 await db.from('interviews').delete().in('interview_id',ids);
 await db.from('users').delete().eq('id',uid).eq('email',email);
 await db.auth.admin.deleteUser(uid);
}
})().catch(error=>{console.error(error.message);process.exitCode=1});
