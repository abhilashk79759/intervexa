(async()=>{
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {randomUUID}=require('node:crypto');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
const page=await browser.newPage({reducedMotion:'reduce'});
const base=process.argv[2]||'http://127.0.0.1:3018';
const synthetic='intervexa-ui-'+randomUUID().slice(0,8)+'@example.com';
let submits=0;
await page.route('**/auth/v1/signup**',async route=>{
++submits;
const body=route.request().postDataJSON();
assert.equal(body.email,synthetic);
assert.equal(body.data.role,'candidate');
await route.fulfill({status:200,json:{id:randomUUID(),aud:'authenticated',role:'authenticated',email:synthetic}});
});
await page.goto(base+'/signup');
const dialog=page.getByRole('dialog');
await dialog.getByLabel('Full Name').fill('Intervexa UI QA');
await dialog.getByLabel('Email Address').fill(synthetic);
await dialog.getByLabel('Password',{exact:true}).fill('Intervexa-Testing!170');
await dialog.getByRole('button',{name:'Sign Up',exact:true}).click();
await dialog.getByRole('heading',{name:'Verify Your Email'}).waitFor();
assert.equal(submits,1);
console.log('Sign-up submission requests once and shows verification with a simulated provider response');
await page.goto(base+'/login');
await dialog.getByLabel('Email Address').fill(synthetic);
const recovery=page.waitForResponse(r=>r.url().includes('/auth/v1/recover'));
await dialog.getByRole('button',{name:'Forgot Password?'}).click();
const response=await recovery;
console.log('Live password recovery request',response.status());
await dialog.getByRole('status').filter({hasText:'If an account exists'}).waitFor({timeout:12000});
console.log('Recovery confirmation shows in the dialog');
}finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
