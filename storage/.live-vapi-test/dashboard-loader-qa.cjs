const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright-core');
const req=require('node:module').createRequire(process.cwd()+'/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db=req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const base='http://127.0.0.1:3028';
(async()=>{
 const email='loading-style-qa-'+randomUUID().slice(0,8)+'@example.com',password=randomUUID()+'Aa1!';
 const auth=await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'candidate',full_name:'Loading QA'}});
 assert.ifError(auth.error);
 const uid=auth.data.user.id;
 let browser;
 try {
  assert.ifError((await db.from('users').upsert({id:uid,email,role:'candidate',credits:5})).error);
  browser=await chromium.launch({channel:'chrome'});
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  await page.goto(base+'/login');
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('Email Address').fill(email);
  await dialog.getByLabel('Password',{exact:true}).fill(password);
  await dialog.getByRole('button',{name:'Sign In',exact:true}).click();
  await page.waitForURL('**/candidate');
  let resolveRequest;
  const pause=new Promise(resolve=>{resolveRequest=resolve;});
  await page.route('**/api/candidate/results?**',async route=>{await pause;await route.continue();});
  try {
   const response=await page.goto(base+'/evaluation',{waitUntil:'domcontentloaded'});
   const html=await response.text();
   assert.match(html,/class="dashboard-loading" role="status"/);
   const inline=page.locator('.dashboard-loading-inline');
   await inline.getByText('Loading evaluations…',{exact:true}).waitFor();
   const colors=await inline.evaluate(el=>{
    const circle=getComputedStyle(el.querySelector('.dashboard-loading-spinner'));
    return {background:getComputedStyle(el).backgroundColor,border:circle.borderTopColor,animation:circle.animationName};
   });
   assert.equal(colors.background,'rgb(255, 255, 255)');
   assert.equal(colors.border,'rgb(4, 117, 64)');
   assert.equal(colors.animation,'none');
   const voiceColors=await page.evaluate(()=>{
    const loader=document.createElement('div');
    loader.className='flex min-h-screen items-center justify-center bg-[#070614]';
    const spinner=document.createElement('div');
    spinner.className='h-8 w-8 animate-spin rounded-full border-4 border-violet-500 border-t-transparent';
    loader.append(spinner);
    document.querySelector('main').append(loader);
    const values={background:getComputedStyle(loader).backgroundColor,border:getComputedStyle(spinner).borderTopColor};
    loader.remove();return values;
   });
   assert.deepEqual(voiceColors,{background:'rgb(248, 250, 252)',border:'rgb(4, 117, 64)'});
   console.log('Verified full-page fallback markup and white inline panel, emerald spinner, and reduced motion in a mobile browser.');
  } finally { resolveRequest(); }
  await page.getByRole('heading',{name:'No Evaluations Available Yet'}).waitFor();
 } finally {
  if(browser) await browser.close();
  await db.from('users').delete().eq('id',uid).eq('email',email);
  await db.auth.admin.deleteUser(uid);
 }
})().catch(error=>{console.error(error.message);process.exitCode=1});

