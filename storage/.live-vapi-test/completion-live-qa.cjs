const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright-core');
const req = require('node:module').createRequire(process.cwd() + '/package.json');
req('@next/env').loadEnvConfig(process.cwd());
const db = req('@supabase/supabase-js').createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const base = process.env.INTERVEXA_TEST_BASE || 'http://127.0.0.1:3019';
const id = randomUUID();
const name = 'Intervexa Voice Design Verification ' + id.slice(0,8);
const email = 'voice-e2e-' + id.slice(0,12) + '@example.com';
const password = randomUUID() + 'Aa1!';
(async () => {
  const seed = await db.from('interviews').insert({ interview_id: id, useremail: 'practice@intelliinterview.local', jobposition: name, jobdescription: 'Software engineering technical mock interview.', duration: '5 mins', type: 'Technical', status: 'created', credit_deducted: true, coding_enabled: false, questionlist: [{ id: 'q-1', question: 'How does binary search work, and what is its time complexity?' }] });
  if (seed.error) throw Error(seed.error.code + ' ' + seed.error.message);
  console.log('Interview ID', id);
  const account = await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:'candidate',full_name:'Vapi Voice Tester'}});
  assert.ifError(account.error);
  const uid = account.data.user.id;
  assert.ifError((await db.from('candidate_coding_attempts').insert({interview_id:id,candidate_id:uid,candidate_name:'Vapi Voice Tester',questions:[],status:'passed',score:90})).error);
  assert.ifError((await db.from('users').upsert({id:uid,email,role:'candidate',credits:5})).error);
  const physicalMic = process.argv.includes('--physical-mic');
  const args = ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  if (!physicalMic) args.push('--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + __dirname + '/native.wav');
  const browser = await chromium.launch({ channel: 'chrome', headless: !physicalMic, args });
  let context;
  let page;
  const calls = [];
  const latency = [];
  const activity = new Set();
  try {
    context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1280, height: 960 } });
    page = await context.newPage();
    const matrix = process.argv.includes('--manual-matrix');
    const silenceCheck = matrix || process.argv.includes('--check-silent');
    if (silenceCheck) await page.addInitScript(() => {
      const readSamples = AnalyserNode.prototype.getFloatTimeDomainData;
      window.silenceSetupMeter = true;
      window.setupMicGain = 1;
      AnalyserNode.prototype.getFloatTimeDomainData = function(samples) {
        if (window.silenceSetupMeter) samples.fill(0);
        else {
          readSamples.call(this, samples);
          for (let index = 0; index < samples.length; index++) samples[index] *= window.setupMicGain;
        }
      };
    });
    if (matrix) await page.addInitScript(() => {
      if (!navigator.mediaDevices) return;
      window.setupMicFailure = 'NotAllowedError';
      window.setupMicTracks = [];
      window.setupMicOverlaps = [];
      window.setupMicRequests = [];
      const enumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
      navigator.mediaDevices.enumerateDevices = async () => [
        ...(await enumerate()).filter(device => device.kind !== 'audioinput'),
        {kind:'audioinput',deviceId:'built-in-qa',label:'Built-in QA Microphone'},
        {kind:'audioinput',deviceId:'external-qa',label:'External QA Microphone'},
      ];
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        const failure = window.setupMicFailure;
        if (failure) throw new DOMException('Test fixture', failure);
        const selected = constraints.audio?.deviceId?.exact || 'built-in-qa';
        window.setupMicOverlaps.push(window.setupMicTracks.filter(track => track.readyState === 'live').length);
        window.setupMicRequests.push(selected);
        const stream = await getUserMedia({...constraints,audio:true});
        for (const track of stream.getAudioTracks()) {
          const getSettings = track.getSettings.bind(track);
          track.getSettings = () => ({ ...getSettings(), deviceId: selected });
          Object.defineProperty(track,'label',{value:selected==='external-qa'?'External QA Microphone':'Built-in QA Microphone'});
          window.setupMicTracks.push(track);
        }
        return stream;
      };
    });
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
      if (/\[VAPI\] (Startup Failure Details|Fatal Error Details)/.test(event.text())) {
        const details = await event.args()[1]?.jsonValue().catch(() => null);
        if (details) console.log('Vapi connection diagnostic', details.errorName, details.stage, String(details.actualErrorMessage).replace(/https?:\/\/\S+/g, '[url]'));
      }
      if (/\[MIC DIAGNOSTICS\].*reattach/i.test(event.text())) console.log(event.text().slice(0, 180));
      if (physicalMic && /\[MIC DIAGNOSTICS\] Vapi local microphone input activity changed/.test(event.text())) {
        const data = await event.args()[1]?.jsonValue().catch(() => null);
        if (data?.activity === 'audio-detected') console.log('Provider input observer detected audio');
      }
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
    await page.waitForURL('**/candidate', { waitUntil: 'commit' });
    const finalEvaluationCheck = process.argv.includes('--final-evaluation');
    if (finalEvaluationCheck) {
      const menu = page.getByRole('button', { name: 'Open sidebar menu' });
      const drawer = page.getByRole('dialog', { name: 'Workspace navigation' });
      await menu.click();
      for (const name of ['Dashboard', 'Interview Studio', 'Resume Interview', 'Interview History']) {
        await drawer.getByRole('link', {name,exact:true}).waitFor();
      }
      await page.keyboard.press('Escape');
      await drawer.waitFor({state:'hidden'});
      assert(await menu.evaluate(button => button === document.activeElement));
      await page.setViewportSize({width:390,height:844});
      const welcomeToast = page.locator('[data-sonner-toast]').filter({hasText:'Welcome back'});
      if (await welcomeToast.isVisible()) await welcomeToast.getByRole('button', { name: /close toast/i }).click();
      await menu.click();
      await drawer.getByRole('link',{name:'Reports',exact:true}).click();
      await page.waitForURL('**/reports');
      await drawer.waitFor({state:'hidden'});
      await page.setViewportSize({width:1280,height:960});
      console.log('Desktop sidebar opened, closed with Escape and restored focus. Mobile navigation closed the drawer after choosing Reports.');
      if (process.argv.includes('--sidebar-only')) return;
    }
    if (matrix) {
      await page.goto(base + '/interview/123?micDiagnostics=1');
      await page.getByText('Invalid interview link.',{exact:true}).waitFor();
      assert.equal(await page.getByText('Microphone diagnostics',{exact:true}).count(),0);
      await page.goto(base + '/interview/' + id + '?qa=1');
      await page.getByText('Voice Interview Setup',{exact:true}).waitFor();
      assert.equal(await page.getByText('Microphone diagnostics',{exact:true}).count(),0);
      console.log('Diagnostics stayed off the invalid Coding Round URL and regular Voice Interview Setup.');
    }
    await page.goto(base + '/interview/' + id + (matrix ? '?qa=1&micDiagnostics=1' : ''), { timeout: 90000 });
    await page.waitForFunction(() => document.querySelector('#voice-full-name')?.value === 'Vapi Voice Tester');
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
    assert.equal(await page.getByLabel('Full Name').inputValue(),'Vapi Voice Tester');
    await page.getByRole('button', { name: 'Test Mic', exact: true }).click();
    if (matrix) {
      await page.getByText('Microphone permission denied. Allow microphone access in your browser settings.',{exact:true}).waitFor();
      for (const [failure, message] of [
        ['NotFoundError', 'No microphone device found. Connect a microphone and try again.'],
        ['NotReadableError', 'Microphone is currently unavailable. Check whether another application is using it.'],
      ]) {
        await page.evaluate(name => { window.setupMicFailure = name; }, failure);
        await page.getByRole('button',{name:'Retry Mic',exact:true}).click();
        await page.getByText(message,{exact:true}).waitFor();
      }
      await page.evaluate(() => { window.setupMicFailure = null; });
      await page.getByRole('button',{name:'Retry Mic',exact:true}).click();
      for (let count = 0; count < 2; count += 1) {
        await page.getByText('Microphone connected. Speak to test.',{exact:true}).waitFor();
        await page.getByRole('button',{name:'Restart Test',exact:true}).click();
      }
      await page.getByText('Microphone connected. Speak to test.',{exact:true}).waitFor();
      assert.deepEqual(await page.evaluate(() => window.setupMicOverlaps), [0, 0, 0]);
      console.log('Permission denied, missing device, busy device, granted permission, and serial restart verified.');
    }
    if (physicalMic) console.log('PHYSICAL MIC READY: Speak briefly to activate the setup meter.');
    await page.getByRole('checkbox').check();
    if (silenceCheck) {
      await page.getByText('No sound detected', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Retry Mic', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Begin Voice Interview' }).click();
      await page.getByText('Finish the microphone test by speaking aloud until the meter shows Audio detected.', {exact:true}).waitFor();
      assert.equal(calls.length, 0);
      if (matrix) await page.getByRole('combobox', {name:'Microphone input',exact:true}).selectOption('external-qa');
      else await page.getByRole('button',{name:'Retry Mic',exact:true}).click();
      await page.evaluate(matrix => { window.silenceSetupMeter = false; if (matrix) window.setupMicGain = 0.08; }, matrix);
      console.log('Silent input showed a retry and blocked the start. Retest now uses prerecorded speech.');
    }
    await page.getByText('Audio detected', { exact: true }).waitFor({ timeout: physicalMic ? 120000 : 45000 });
    await page.getByText('Microphone Test Successful', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Test Again', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Retry Mic', exact: true }).count(), 0);
    if (matrix) {
      const diagnostics = page.locator('details').filter({hasText:'Microphone diagnostics'});
      await diagnostics.getByText('External QA Microphone',{exact:true}).waitFor();
      await page.waitForFunction(() => {
        const panel = [...document.querySelectorAll('details')].find(item => item.textContent.includes('Microphone diagnostics'));
        const fields = Object.fromEntries([...panel.querySelectorAll('dt')].map(term => [term.textContent, term.nextElementSibling.textContent]));
        return fields.AudioContext === 'running' && fields['Voice detected'] === 'YES' && Number(fields.RMS) > 0 && Number(fields.Peak) >= Number(fields.RMS);
      });
      const meter = page.getByRole('meter');
      await page.waitForFunction(() => Number(document.querySelector('[role=meter]')?.getAttribute('aria-valuenow')) > 0);
      console.log('Reduced-gain speech passed the manual microphone test.');
      const otherTab = await context.newPage();
      await otherTab.bringToFront();
      const hidden = await page.evaluate(() => document.hidden);
      await page.bringToFront();
      await otherTab.close();
      await page.evaluate(() => {
        window.silenceSetupMeter = true;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      });
      await page.waitForFunction(() => document.querySelector('[role=meter]')?.getAttribute('aria-valuenow') === '0');
      await page.evaluate(() => { window.setupMicGain = 1; window.silenceSetupMeter = false; });
      await page.waitForFunction(() => Number(document.querySelector('[role=meter]')?.getAttribute('aria-valuenow')) > 0);
      console.log('Meter returned to zero during silence and detected normal input after focus returned.', {browserReportedHidden:hidden, level:await meter.getAttribute('aria-valuenow')});
    }
    console.log('Setup title, duration, network, compatibility, and real input meter passed');
    if (process.argv.includes('--setup-only')) return;
    await page.getByRole('button', { name: 'Begin Voice Interview' }).click();
    await page.locator('.voice-status, .voice-live-status').waitFor({ timeout: 35000 });
    await page.waitForFunction(() => document.querySelector('.voice-live-status')?.getAttribute('data-connected') === 'true', { timeout: 35000 });
    if (matrix) {
      assert(await page.evaluate(() => window.setupMicTracks.slice(0, 4).every(track => track.readyState === 'ended') && window.setupMicOverlaps.slice(0, 5).every(count => count === 0)));
      assert.deepEqual(await page.evaluate(() => window.setupMicRequests.slice(3,5)), ['external-qa','external-qa']);
      console.log('Temporary test tracks ended before the fresh interview stream was requested.');
    }
    if (physicalMic) console.log('PHYSICAL INTERVIEW CONNECTED: Wait for the interviewer’s question, then answer aloud.');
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
    for (let index = 0; index < (physicalMic ? 110 : 83); index++) {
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
    if (physicalMic) console.log('PHYSICAL MIC PASSED: Both speakers appeared in the transcript and the interviewer asked a follow-up.');
    if (process.argv.includes('--voice-only')) {
      console.log(JSON.stringify({latency, activity:[...activity], calls:calls.length, twoWayVoice:true, physicalMic}));
      return;
    }
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await page.locator('.voice-actions button').count(), 2);
    await page.screenshot({ path: __dirname + '/voice-live-desktop.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: __dirname + '/voice-live-mobile.png', fullPage: true });
    const micOn = page.getByRole('button', { name: 'Mic On', exact: true });
    await micOn.click();
    const micOff = page.getByRole('button', { name: 'Mic Off', exact: true });
    await micOff.waitFor();
    await page.waitForFunction(() => /Microphone muted/.test(document.querySelector('.voice-live-status')?.textContent || ''));
    await page.waitForFunction(() => document.querySelector('.voice-mic')?.textContent === 'Mic Off');
    await micOff.click({ delay: 350 });
    await micOn.waitFor();
    let releaseSubmit;
    const submitReleased = new Promise(resolve => { releaseSubmit = resolve; });
    await page.route('**/api/candidate/submit', async route => {
      await submitReleased;
      await route.continue();
    });
    await page.getByRole('button', { name: 'End Interview', exact: true }).click();
    try {
      await page.getByText('Call ended', { exact: true }).waitFor();
      await micOff.waitFor();
      assert.equal(await micOff.isDisabled(), true);
      console.log('Mute and unmute worked. During submission, the microphone showed off and the call showed ended.');
    } finally {
      releaseSubmit();
    }
    const completed = page.getByRole('heading', { name: 'Interview Completed', exact: true });
    await completed.waitFor({ timeout: 60000 });
    await page.waitForURL(/completed=1/);
    await page.getByRole('heading',{name:'Coding Round Evaluation'}).waitFor();
    await page.getByRole('heading',{name:'Final Status'}).waitFor();
    if (finalEvaluationCheck) {
      const final = page.locator('.completion-status');
      assert.match(await final.innerText(), /SELECTED|REJECTED/);
      assert.doesNotMatch(await final.innerText(), /pending/i);
    }
    assert.equal(await page.getByText('90%', {exact:true}).count() > 0, true);
    await page.reload();
    await completed.waitFor({ timeout: 45000 });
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
    if (finalEvaluationCheck) {
      assert.deepEqual(saved.scores.completion_evaluation,reports.data[0].scores.completion_evaluation);
      assert(['selected','rejected'].includes(saved.decision));
      console.log('Final evaluation after refresh', JSON.stringify(saved.scores.completion_evaluation));
      if (process.argv.includes('--require-score')) {
        const evaluation = saved.scores.voice_evaluation;
        assert(evaluation?.percent > 0 && evaluation.percent <= 100, 'Expected a grounded voice score');
        assert.equal(Object.keys(evaluation.scores).length, 6);
        assert.equal(saved.scores.completion_evaluation.voiceScore, evaluation.percent);
      }
    }
    console.log(JSON.stringify({id,latency, activity:[...activity], calls:calls.length, durableTranscriptLength:saved.conversation_transcript.length, report:saved.id, reportAfterRefresh:true, aiAndCandidateTranscriptAfterRefresh:true, geminiStatus:saved.scores?.gemini_status || null, turnTable:turns.error?.code || 'available'}));
  } catch (error) {
    console.log('UI at failure', (await page?.locator('body').innerText().catch(() => '') || '').slice(0, 1700));
    const t = await db.from('interview_transcripts').select('speaker').eq('interview_id', id);
    const r = await db.from('interview_results').select('id').eq('interview_id', id);
    console.log(JSON.stringify({ latency, calls: calls.length, turns: t.data, reports: r.data }));
    throw error;
  } finally {
    await browser.close();
    await db.from('interviews').delete().eq('interview_id',id).eq('jobposition',name);
    await db.from('users').delete().eq('id',uid).eq('email',email);
    await db.auth.admin.deleteUser(uid);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });







