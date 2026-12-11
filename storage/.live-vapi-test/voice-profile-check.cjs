const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const req = require('node:module').createRequire(process.cwd() + '/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db = req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false}});
const { chromium } = require('playwright-core');
const base = 'http://127.0.0.1:3019';
const email = 'voice-profile-' + randomUUID().slice(0,12) + '@example.com';
const password = randomUUID() + 'Aa1!';
const name = 'Voice Profile Verification';
(async () => {
  const result = await db.auth.admin.createUser({ email, password, email_confirm:true, user_metadata:{role:'candidate',full_name:name} });
  assert.ifError(result.error);
  const uid = result.data.user.id;
  let browser;
  try {
    const user = await db.from('users').upsert({id:uid,email,role:'candidate',credits:5});
    assert.ifError(user.error);
    browser = await chromium.launch({channel:'chrome'});
    const page = await browser.newPage();
    await page.goto(base+'/login?redirect=%2Fcandidate');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email Address').fill(email);
    await dialog.getByLabel('Password',{exact:true}).fill(password);
    await dialog.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.waitForURL('**/candidate',{timeout:25000});
    await page.goto(base+'/interview/3d1be2ec-6084-497b-9ccc-896d9d672baa');
    await page.waitForFunction(expected => document.querySelector('#voice-full-name')?.value === expected,name);
    const profile = page.locator('.voice-profile summary');
    assert.match(await profile.innerText(), /Voice Profile Verification/);
    await profile.click();
    await page.getByRole('link',{name:'Profile & Settings'}).waitFor();
    console.log('Authenticated Supabase candidate profile prefilled Full Name and populated the account menu.');
  } finally {
    if (browser) await browser.close();
    await db.from('users').delete().eq('id',uid).eq('email',email);
    await db.auth.admin.deleteUser(uid);
  }
})().catch(error => { console.error(error); process.exitCode=1; });
