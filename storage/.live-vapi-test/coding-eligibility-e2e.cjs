const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');
const req = require('node:module').createRequire(process.cwd() + '/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db = req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const base = process.env.INTERVEXA_TEST_BASE || 'http://127.0.0.1:3021';
const id = randomUUID();
const failing = process.argv.includes('--fail');
const name = (failing ? 'Database Developer' : 'Full Stack Developer') + ' Coding E2E ' + id.slice(0,8);
const email = 'voice-e2e-' + id.slice(0,12) + '@example.com';
const password = randomUUID() + 'Aa1!';
(async () => {
  const seed = await db.from('interviews').insert({ interview_id: id, useremail: 'practice@intelliinterview.local', jobposition: name, jobdescription: 'Software engineering technical mock interview.', duration: '5 mins', type: 'Technical', status: 'created', credit_deducted: true, coding_enabled: false, questionlist: [{ id: 'q-1', question: 'How does binary search work, and what is its time complexity?' }] });
  if (seed.error) throw Error(seed.error.code + ' ' + seed.error.message);
  console.log('Interview ID', id);
  const account = await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'candidate',full_name:'Vapi Voice Tester'}});
  assert.ifError(account.error);
  const uid = account.data.user.id;
  assert.ifError((await db.from('users').upsert({id:uid,email,role:'candidate',credits:5})).error);
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-audio-capture=' + __dirname + '/native.wav', '--autoplay-policy=no-user-gesture-required'] });
  let context;
  let page;
  const calls = [];
  const latency = [];
  const activity = new Set();
  try {
    context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1280, height: 960 } });
    page = await context.newPage();
    page.on('request', request => {
      if (request.method() === 'POST' && /\/call\/web$/.test(new URL(request.url()).pathname)) calls.push(request.url());
    });
    page.on('response', response => {
      if (/\/call\/web$|\/api\/candidate\/submit$|\/api\/interview\/(save-turn|validate)$/.test(new URL(response.url()).pathname)) {
        console.log('HTTP', response.status(), new URL(response.url()).pathname);
      }
    });
    page.on('pageerror', error => console.log('Page error', error.message));
    page.on('console', async event => {
      if (/PROVIDER_CONNECTED|CANDIDATE_TURN_COMPLETED|Startup Result|Session Validate|Failed|MICROPHONE_INITIALIZED/.test(event.text().slice(0, 100))) console.log(event.text().slice(0, 220));
      if (event.text().startsWith('[AI_RESPONSE_STARTED]')) {
        const data = await event.args()[1]?.jsonValue().catch(() => null);
        if (typeof data?.responseLatencyMs === 'number') latency.push(data.responseLatencyMs);
      }
    });
    await page.goto(base + '/login?redirect=%2Fcandidate');
    const login = page.getByRole('dialog');
    await login.getByLabel('Email Address').fill(email);
    await login.getByLabel('Password',{exact:true}).fill(password);
    await login.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.waitForURL('**/candidate');
    const firstEligibility = page.waitForRequest(req => req.url().includes('/api/coding/eligibility?'));
    await page.goto(base + '/interview/' + id, { timeout: 90000 });
    const authHeaders = await (await firstEligibility).allHeaders();
    const authorization = authHeaders.authorization ? {authorization:authHeaders.authorization} : {};
    assert.equal((await fetch(base + '/api/candidate/results')).status, 401);
    assert.equal((await fetch(base + '/api/candidate/results?email=unrelated@example.com', {headers:authorization})).status, 403);
    assert.equal((await fetch(base + '/api/candidate/results', {headers:authorization})).status, 200);
    console.log('Candidate results denied guest and cross-account requests and allowed the signed-in candidate.');
    const validationRequest = () => page.request.post(base + '/api/interview/validate', {headers:authorization,data:{interview_id:id,candidate_email:email}});
    const assertBlocked = async () => {
      const denied = await validationRequest();
      assert.equal(denied.status(),403);
      assert.equal((await denied.json()).sessionToken,undefined);
    };
    await page.getByRole('button',{name:'Begin Coding Round'}).waitFor();
    await page.waitForFunction(() => document.querySelector('#voice-full-name')?.value === 'Vapi Voice Tester');
    if (!process.argv.includes('--expect-old-signin')) await assertBlocked();
    const generatedResponse = page.waitForResponse(response => response.url().endsWith('/api/coding/eligibility') && response.request().method() === 'POST');
    await page.getByRole('button',{name:'Begin Coding Round'}).click();
    const generation = await generatedResponse;
    const generated = await generation.json();
    assert(generation.ok(), JSON.stringify(generated));
    const problems = generated.attempt.problems;
    const languages = problems.map(q => q.languages[0]);
    if (process.argv.includes('--auth-interruption')) {
      const editor = page.getByRole('button', {name:'Question 1',exact:true});
      await editor.waitFor();
      const authClient = req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {auth:{persistSession:false}});
      const signedIn = await authClient.auth.signInWithPassword({email,password});
      assert.ifError(signedIn.error);
      const cookie = (await context.cookies(base)).find(item => /^sb-.+-auth-token(?:\.\d+)?$/.test(item.name));
      assert(cookie, 'Browser Supabase session cookie missing');
      const broadcast = (event, session) => page.evaluate(({name,event,session}) => {
        const channel = new BroadcastChannel(name);
        channel.postMessage({event,session});
        channel.close();
      }, {name:cookie.name.replace(/\.\d+$/, ''),event,session});
      const profileRoute = '**/api/auth/profile*';
      let allowRequests = false;
      await page.route(profileRoute, route => allowRequests ? route.continue() : route.fulfill({status:503,json:{error:'Temporarily unavailable'}}));
      const profileFailure = page.waitForResponse(response => response.url().includes('/api/auth/profile') && response.status() === 503);
      await broadcast('TOKEN_REFRESHED', signedIn.data.session);
      await (await profileFailure).finished();
      if (process.argv.includes('--expect-old-signin')) {
        await page.getByRole('link',{name:'Sign in to continue'}).waitFor();
        console.log('Reproduced the screenshot: a temporary profile error replaced an active Coding Round with sign in.');
        return;
      }
      await assert.rejects(page.getByRole('link',{name:'Sign in to continue'}).waitFor({timeout:1200}), {name:'TimeoutError'});
      assert.equal(await editor.isVisible(), true);
      const storageKey = 'intervexa-coding:' + uid + ':' + id;
      const source = '# QA draft stays with this candidate';
      await page.evaluate(({storageKey,id,language,source}) => localStorage.setItem(storageKey,JSON.stringify({[id]:{language,source}})), {storageKey,id:problems[0].id,language:languages[0],source});
      await page.reload();
      const retrySession = page.getByRole('button',{name:'Retry session check'});
      await retrySession.waitFor();
      assert.equal(await page.getByRole('link',{name:'Sign in to continue'}).count(), 0);
      allowRequests = true;
      await retrySession.click();
      await editor.waitFor();
      await page.locator('.monaco-editor').getByText('QA draft stays with this candidate',{exact:false}).waitFor();
      await page.unroute(profileRoute);
      console.log('Active Coding Round remained visible during a profile refresh failure. Retry after reload restored the existing draft.');
    }
    for (const expected of failing ? ['python','sql'] : ['python','html','css','javascript']) assert(languages.includes(expected));
    assert(problems.every(question => !('hidden_test_cases' in question)));
    const sampleSolutions = {
      html: '<form><label for="email">Email</label><input id="email" name="email" type="email" required><button>Submit</button></form>',
      css: '.cards { display: grid; gap: 1rem; grid-template-columns: 1fr 1fr; } @media(max-width:600px) { .cards { grid-template-columns: 1fr; } }',
      javascript: "const orders = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(orders.filter(o => o.status === 'paid').reduce((sum, o) => sum + (o.amount || 0), 0));",
      sql: 'SELECT name, 9999 FROM departments ORDER BY name',
      python: 'print("incorrect")',
    };
    const practicalIndex = languages.indexOf(failing ? 'sql' : 'javascript');
    const allSolutions = Object.fromEntries(problems.map(q => [q.id,{language:q.languages[0],source:sampleSolutions[q.languages[0]]}]));
    const storageKey = 'intervexa-coding:' + uid + ':' + id;
    const onlyOne = process.argv.includes('--submit-feedback');
    const saveSolutions = draft => page.evaluate(({storageKey,draft}) => localStorage.setItem(storageKey,JSON.stringify(draft)), {storageKey,draft});
    if (onlyOne) {
      await page.getByRole('button',{name:'Submit Coding Round',exact:true}).click();
      await page.getByRole('alert').filter({hasText:'Enter at least one solution before submitting.'}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Submit with unanswered questions',exact:true}).count(),0);
    }
    await saveSolutions(onlyOne ? {[problems[practicalIndex].id]:allSolutions[problems[practicalIndex].id]} : allSolutions);
    await page.reload();
    await page.getByRole('button',{name:'Question ' + (practicalIndex+1),exact:true}).click();
    const runResponse = page.waitForResponse(response => response.url().endsWith('/api/coding/eligibility') && response.request().method() === 'POST');
    await page.getByRole('button',{name:'Run Code',exact:true}).click();
    const run = await runResponse;
    const runBody = await run.json();
    assert(run.ok(),JSON.stringify(runBody));
    assert.equal(runBody.result.passedTestCases, failing ? 0 : runBody.result.totalTestCases);
    await page.getByRole('list',{name:'Sample test results'}).getByRole('listitem').first().waitFor();
    if (onlyOne) {
      assert.equal(await page.getByRole('button',{name:'Submit Coding Round',exact:true}).isEnabled(),true);
      let incompleteSubmits = 0;
      page.on('request', request => {
        if (request.url().endsWith('/api/coding/eligibility') && request.method()==='POST' && request.postDataJSON()?.action==='submit') incompleteSubmits++;
      });
      await page.getByRole('button',{name:'Submit Coding Round',exact:true}).click();
      await page.getByRole('alert').filter({hasText:'Questions left blank: 1, 2, 3.'}).waitFor();
      assert.equal(incompleteSubmits,0);
      assert.equal(await page.getByRole('list',{name:'Sample test results'}).isVisible(),true);
      console.log('Passed sample tests for Question 4. Clicking Submit opened the confirmation for questions left blank.');
    }
    const submitted = page.waitForResponse(response => response.url().endsWith('/api/coding/eligibility') && response.request().method() === 'POST',{timeout:120000});
    await page.getByRole('button',{name:onlyOne ? 'Submit with unanswered questions' : 'Submit Coding Round',exact:true}).click();
    const submission = await submitted;
    const savedAttempt = await submission.json();
    assert(submission.ok(),JSON.stringify(savedAttempt));
    assert.equal(savedAttempt.attempt.status,failing || onlyOne ? 'failed' : 'passed');
    const repeat = await page.request.post(base + '/api/coding/eligibility', {headers:authorization,data:{action:'submit',interviewId:id,solutions:{}}});
    assert.equal(repeat.status(),200);
    assert.equal((await repeat.json()).attempt.score,savedAttempt.attempt.score);
    const stored = await db.from('candidate_coding_attempts').select('status,score,results').eq('interview_id',id).eq('candidate_id',uid).single();
    assert.ifError(stored.error);
    assert.equal(stored.data.score,savedAttempt.attempt.score);
    assert.equal(stored.data.results.length,problems.length);
    if (onlyOne) {
      assert.equal(stored.data.results.filter(result => result.unanswered && result.credit === 0).length, problems.length-1);
      assert.equal(Object.keys(savedAttempt.attempt.solutions).length, 1);
      assert(savedAttempt.attempt.score > 0 && savedAttempt.attempt.score < 70);
    }
    console.log(JSON.stringify({role:name,codingScore:savedAttempt.attempt.score,status:savedAttempt.attempt.status,persisted:true}));
    if (failing || onlyOne) {
      await page.getByText('You Are Not Eligible for the Interview',{exact:true}).waitFor();
      await page.reload();
      await page.getByText('You Are Not Eligible for the Interview',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Begin Voice Interview'}).count(),0);
      await assertBlocked();
      assert.equal(calls.length,0);
      console.log('Below-threshold round blocked Voice Setup and direct validation after refresh.');
      return;
    }
    await page.getByRole('button',{name:'Begin Voice Interview'}).waitFor();
    await page.reload();
    await page.getByRole('button',{name:'Begin Voice Interview'}).waitFor();
    assert.equal(await page.getByLabel('Full Name').inputValue(),'Vapi Voice Tester');
    console.log('Passed coding round unlocked Voice Setup and kept the name after refresh');
    if (process.argv.includes('--setup-only')) return;
    await page.getByRole('heading', { name, exact: true }).waitFor();
    assert.match(await page.locator('.voice-setup-tags').innerText(), /5 mins/);
    await page.getByText('Compatible', { exact: true }).waitFor();
    await context.setOffline(true);
    await page.getByText('Disconnected', { exact: true }).waitFor();
    await context.setOffline(false);
    await page.getByText('Connected', { exact: true }).waitFor();
    await page.screenshot({ path: __dirname + '/voice-setup-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: __dirname + '/voice-setup-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 960 });

    await page.getByRole('button', { name: 'Test Mic', exact: true }).click();
    await page.getByText('Default microphone track is live', { exact: true }).waitFor();
    await page.getByRole('checkbox').check();
    await page.getByText('Audio detected', { exact: true }).waitFor({ timeout: 45000 });
    console.log('Setup title, duration, network, compatibility, and real input meter passed');
    await page.getByRole('button', { name: 'Begin Voice Interview' }).click();
    await page.locator('.voice-status, .voice-live-status').waitFor({ timeout: 35000 });
    await page.waitForFunction(() => document.querySelector('.voice-live-status')?.getAttribute('data-connected') === 'true', { timeout: 35000 });
    const timer = await page.locator('.voice-timer').innerText();
    assert.match(timer, /\/ 05:00/);
    await page.waitForFunction(previous => document.querySelector('.voice-timer')?.textContent !== previous, timer);
    await page.evaluate(() => {
      const node = document.querySelector('.voice-waveform');
      window.voiceActivity = new Set([node.dataset.activity]);
      const observer = new MutationObserver(() => window.voiceActivity.add(node.dataset.activity));
      observer.observe(node, { attributes: true, attributeFilter: ['data-activity'] });
    });
    const seen = new Set();
    for (let index = 0; index < 83; index++) {
      if (!await page.locator('.voice-question').count()) break;
      const question = await page.locator('.voice-question').innerText();
      if (!question.startsWith('Waiting') && !seen.has(question)) { seen.add(question); console.log('Live question', question); }
      const answer = await page.locator('.voice-answer').innerText();
      if (latency.length > 0 && seen.size >= 2 && answer && !answer.startsWith('Your transcript')) {
        console.log('Live answer', answer.slice(0, 220));
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    assert(seen.size >= 2, 'Expected opening question and a Vapi follow-up');
    for (const state of await page.evaluate(() => [...window.voiceActivity])) activity.add(state);
    console.log('Observed waveform activity', [...activity]);
    console.log('Vapi web-call count including connection retries:', calls.length);
    await page.locator('.voice-actions').getByRole('button', { name: 'Transcript' }).click();
    const dialog = page.getByRole('dialog', { name: 'Interview Transcript' });
    await dialog.locator('li').first().waitFor();
    assert.match(await dialog.innerText(), /Interviewer/);
    assert.match(await dialog.innerText(), /You/);
    await page.keyboard.press('Escape');
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await page.locator('.voice-actions button').count(), 2);
    await page.screenshot({ path: __dirname + '/voice-live-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: __dirname + '/voice-live-mobile.png', fullPage: true });
    await page.getByRole('button', { name: 'End Interview', exact: true }).click();
    const completed = page.getByRole('heading', { name: 'Interview Completed', exact: true });
    await completed.waitFor({ timeout: 60000 });
    const turns = await db.from('interview_transcripts').select('speaker,transcript').eq('interview_id', id);
    const reports = await db.from('interview_results').select('id,scores,conversation_transcript').eq('interview_id', id);
    if (turns.error) console.log('Dedicated turn table:', turns.error.code, turns.error.message);
    assert.ifError(reports.error);
    assert.match(reports.data[0]?.conversation_transcript || '', /^AI:/im);
    assert.match(reports.data[0]?.conversation_transcript || '', /^Candidate:/im);
    assert(reports.data[0]?.scores?.final_report);
    const transcriptResponse = await page.request.get(base + '/api/interview/save-turn?interview_id=' + id);
    const transcript = await transcriptResponse.json();
    console.log('Turn API before navigation', transcriptResponse.status(), transcript.turns?.length);
    await page.goto(base + '/reports', { timeout: 60000 });
    await page.getByText(name,{exact:true}).first().waitFor({timeout:30000});
    const candidateResults = page.waitForResponse(res => new URL(res.url()).pathname === '/api/candidate/results' && res.ok());
    await page.reload({timeout:60000});
    await page.getByText(name,{exact:true}).first().waitFor({timeout:30000});
    const response = await candidateResults;
    const body = await response.json();
    const saved = body.results?.find(entry => entry.id === reports.data[0].id);
    assert(response.ok() && saved?.scores?.final_report);
    assert.match(saved.conversation_transcript || '', /^AI:/im);
    assert.match(saved.conversation_transcript || '', /^Candidate:/im);
    console.log(JSON.stringify({id,latency, activity:[...activity], calls:calls.length, durableTranscriptLength:saved.conversation_transcript.length, report:saved.id, reportAfterRefresh:true, aiAndCandidateTranscriptAfterRefresh:true, geminiStatus:saved.scores?.gemini_status || null, turnTable:turns.error?.code || 'available'}));
  } catch (error) {
    console.log('UI at failure', (await page?.locator('body').innerText().catch(() => '') || '').slice(0, 1700));
    const t = await db.from('interview_transcripts').select('speaker').eq('interview_id', id);
    const r = await db.from('interview_results').select('id').eq('interview_id', id);
    console.log(JSON.stringify({ latency, calls: calls.length, turns: t.data, reports: r.data }));
    throw error;
  } finally {
    await browser.close();
    await db.from('users').delete().eq('id',uid).eq('email',email);
    await db.auth.admin.deleteUser(uid);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });









