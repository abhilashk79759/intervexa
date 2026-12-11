const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');
const req = require('node:module').createRequire(process.cwd() + '/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db = req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const base = process.env.INTERVEXA_TEST_BASE || 'http://127.0.0.1:3019';
const id = randomUUID();
const name = 'Intervexa Voice Design Verification';
(async () => {
  const seed = await db.from('interviews').insert({ interview_id: id, useremail: 'practice@intelliinterview.local', jobposition: name, jobdescription: 'Software engineering technical mock interview.', duration: '5 mins', type: 'Technical', status: 'created', credit_deducted: true, coding_enabled: false, questionlist: [{ id: 'q-1', question: 'How does binary search work, and what is its time complexity?' }] });
  if (seed.error) throw Error(seed.error.code + ' ' + seed.error.message);
  console.log('Interview ID', id);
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
    await page.goto(base + '/interview/' + id, { timeout: 90000 });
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
    await page.getByLabel('Full Name').fill('Vapi Voice Tester');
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
      if (seen.size >= 2 && answer && !answer.startsWith('Your transcript')) {
        console.log('Live answer', answer.slice(0, 220));
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    assert(seen.size >= 2, 'Expected opening question and a Vapi follow-up');
    for (const state of await page.evaluate(() => [...window.voiceActivity])) activity.add(state);
    assert(activity.has('interviewer') && activity.has('candidate'), 'Expected waveform to reflect both speakers');
    assert.equal(calls.length, 1, 'Exactly one Vapi web call should be created');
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
    assert.match(reports.data[0]?.conversation_transcript || '', /Interviewer:/i);
    assert.match(reports.data[0]?.conversation_transcript || '', /Candidate:/i);
    assert(reports.data[0]?.scores?.final_report);
    await page.reload({ timeout: 60000 });
    await completed.waitFor({ timeout: 30000 });
    const response = await page.request.get(base + '/api/interview/save-turn?interview_id=' + id);
    const payload = await response.json();
    assert(response.ok() && payload.turns?.length >= 2);
    console.log(JSON.stringify({ id, latency, activity: [...activity], calls: calls.length, durableTranscriptLength: reports.data[0].conversation_transcript.length, turnTable: turns.error?.code || 'available', report: reports.data[0].id, turnsAfterRefresh: payload.turns.length, completedAfterRefresh: true }));
  } catch (error) {
    console.log('UI at failure', (await page?.locator('body').innerText().catch(() => '') || '').slice(0, 1700));
    const t = await db.from('interview_transcripts').select('speaker').eq('interview_id', id);
    const r = await db.from('interview_results').select('id').eq('interview_id', id);
    console.log(JSON.stringify({ latency, calls: calls.length, turns: t.data, reports: r.data }));
    throw error;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });


