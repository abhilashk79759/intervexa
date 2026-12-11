const { chromium } = require('playwright-core');
const base = process.argv[2];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const [name, path, heading] of [
      ['Sign In', '/login', /Welcome Back/i],
      ['Sign Up', '/signup', /Create an Account/i],
    ]) {
      const page = await browser.newPage();
      let releaseScripts;
      const scriptsReady = new Promise(resolve => { releaseScripts = resolve; });
      await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, async route => {
        if (page.url() === `${base}/`) await scriptsReady;
        await route.continue().catch(() => {});
      });
      await page.goto(base, { waitUntil: 'commit' });
      try {
        await Promise.all([
          page.waitForURL(`${base}${path}`, { waitUntil: 'commit' }),
          page.getByRole('button', { name, exact: true }).click(),
        ]);
      } finally {
        releaseScripts();
      }
      await page.getByRole('dialog').getByRole('heading', { name: heading }).waitFor();
      console.log(`${name} navigated on the first click with landing-page JavaScript held.`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
