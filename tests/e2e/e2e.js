// Prueba de punta a punta de dj-palooza (motor, decks, sync, cues, loops, automix, biblioteca)
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const OUT = __dirname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = {};
const errors = [];

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        userDataDir: path.join(OUT, 'profile'),
        defaultViewport: { width: 1600, height: 1000 }
    });
    const page = await browser.newPage();
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('requestfailed', r => { if (!r.url().includes('youtube') && !r.url().includes('google')) errors.push('reqfail: ' + r.url() + ' ' + (r.failure() && r.failure().errorText)); }); page.on('response', r => { if (r.status() >= 400) errors.push('http ' + r.status() + ' ' + r.url()); });

    await page.goto(BASE + '/index.html');
    await page.evaluate(() => localStorage.setItem('dj_palooza_auth', 'true'));
    await page.evaluate(() => localStorage.removeItem('dj_palooza_active_track'));
    await page.reload();
    await page.waitForFunction(() => window.djLibrary && window.djLibrary.all().length > 0 && window.djApp && window.djApp.getSetlist().length > 0, { timeout: 20000 });
    await page.mouse.click(800, 30); // primer gesto: crea el motor
    await sleep(2500);

    const ev = (fn, ...a) => page.evaluate(fn, ...a);

    results.library = await ev(() => ({ tracks: djLibrary.all().length, analyzed: djLibrary.all().filter(t => t.analyzed).length,
        energies: [...new Set(djLibrary.all().map(t => t.energy))].sort() }));
    results.setlist = await ev(() => ({ len: djApp.getSetlist().length, first: djApp.getSetlist()[0].title }));
    results.engine = await ev(() => djEngine.ready);
    results.decksLoaded = await ev(() => ({ A: !!djDecks.D.A.el.src, B: !!djDecks.D.B.el.src, wfA: !!djDecks.D.A.wf, wfB: !!djDecks.D.B.wf,
        bpmA: djDecks.deckGrid('A').bpm, offA: djDecks.deckGrid('A').offset, analyzedA: djDecks.deckGrid('A').analyzed }));

    await page.screenshot({ path: path.join(OUT, '1-console.png') });

    // --- Play deck A ---
    await ev(() => djApp.setDeckPlaying('A', true));
    await sleep(2500);
    results.playA = await ev(() => ({ playing: !djDecks.D.A.el.paused, t: djDecks.D.A.el.currentTime.toFixed(2), level: djEngine.deck('A').getLevel().toFixed(3), state: djApp.state() }));

    // --- Play deck B + SYNC ---
    await ev(() => { djEngine.setCrossfader(0.5); djApp.setDeckPlaying('B', true); });
    await sleep(1500);
    await ev(() => window.djDecks.setSync('B', true));
    const phaseErrs = [];
    for (let i = 0; i < 12; i++) {
        await sleep(400);
        phaseErrs.push(await ev(() => {
            const D = djDecks.D, gA = djDecks.deckGrid('A'), gB = djDecks.deckGrid('B');
            const pa = (D.A.el.currentTime - gA.offset) / gA.beat, pb = (D.B.el.currentTime - gB.offset) / gB.beat;
            const d = (pa - pb) - Math.round(pa - pb);
            return +(d * gB.beat * 1000).toFixed(1);
        }));
    }
    results.sync = await ev(() => ({ bpmA: djDecks.effectiveBpm('A').toFixed(2), bpmB: djDecks.effectiveBpm('B').toFixed(2), rateB: djEngine.deck('B').getRate().toFixed(4) }));
    results.syncPhaseErrMs = phaseErrs;
    await page.screenshot({ path: path.join(OUT, '2-playing-sync.png') });
    await ev(() => { djDecks.setSync('B', false); djApp.setDeckPlaying('B', false); djEngine.setCrossfader(0); });

    // --- Hot cue ---
    const libA = await ev(() => djDecks.D.A.libId);
    await ev(() => djDecks.D.A.ui.pads.children[2].click());
    await sleep(800);
    const cuesSrv = await (await fetch(`${BASE}/api/track/${libA}`)).json();
    results.hotcue = { libA, saved: cuesSrv.cues };
    // borrar para no dejar basura
    await ev(() => djDecks.D.A.ui.pads.children[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
    await sleep(500);

    // --- Loop de 1 compás ---
    await ev(() => djDecks.D.A.ui.loops.querySelector('[data-bars="1"]').click());
    const loopInfo = await ev(() => djDecks.D.A.loop && { start: djDecks.D.A.loop.start, end: djDecks.D.A.loop.end });
    const ts = [];
    for (let i = 0; i < 10; i++) { await sleep(300); ts.push(+(await ev(() => djDecks.D.A.el.currentTime)).toFixed(2)); }
    results.loop = { loopInfo, inside: ts.every(t => t >= loopInfo.start - 0.05 && t <= loopInfo.end + 0.05), ts };
    await ev(() => djDecks.D.A.ui.loops.querySelector('.dk-loop-exit').click());

    // --- Automix de 4 compases con sync + bass swap ---
    await ev(() => localStorage.setItem('dj_palooza_automix', JSON.stringify({ bars: 4, sync: true, bassSwap: true, tempoReturn: true })));
    const pre = await ev(() => {
        const tr = djApp.getSetlist()[djApp.state().activeTrackIndex];
        const exitT = djDecks.barTimeFor(tr, parseInt(tr.exitBar), 'A');
        const mixStart = exitT - 4 * djDecks.deckGrid('A').bar;
        djDecks.D.A.el.currentTime = mixStart - 3;
        return { track: tr.title, exitBar: tr.exitBar, exitT: +exitT.toFixed(2), mixStart: +mixStart.toFixed(2) };
    });
    results.automixPre = pre;
    let started = null;
    const mixPhase = [];
    for (let i = 0; i < 60; i++) {
        await sleep(250);
        const s = await ev(() => ({ tr: djApp.state().isTransitioning, active: djApp.state().activeDeck, tA: djDecks.D.A.el.currentTime, bPlaying: !djDecks.D.B.el.paused,
            killLowB: djEngine.deck('B').state.killLow, killLowA: djEngine.deck('A').state.killLow, xf: djEngine.state.crossfader }));
        if (s.tr && !started) { started = { tA: +s.tA.toFixed(2), killLowB: s.killLowB }; }
        if (s.tr) {
            mixPhase.push(await ev(() => {
                const D = djDecks.D, gA = djDecks.deckGrid('A'), gB = djDecks.deckGrid('B');
                const pa = (D.A.el.currentTime - gA.offset) / gA.beat, pb = (D.B.el.currentTime - gB.offset) / gB.beat;
                const d = (pa - pb) - Math.round(pa - pb);
                return +(d * gB.beat * 1000).toFixed(1);
            }));
            if (mixPhase.length === 3) await page.screenshot({ path: path.join(OUT, '3-automix.png') });
        }
        if (started && !s.tr) { results.automixEnd = s; break; }
    }
    results.automixStart = started;
    results.automixPhaseErrMs = mixPhase;
    results.afterMix = await ev(() => ({ state: djApp.state(), Bplaying: !djDecks.D.B.el.paused, Aplaying: !djDecks.D.A.el.paused,
        rateB: djEngine.deck('B').getRate().toFixed(4), glide: !!djDecks.D.B.glide, nextOnA: (window.getDeckTrack('A') || {}).title }));

    // --- Biblioteca: abrir, cargar tema en el deck libre ---
    await ev(() => djLibrary.open());
    await sleep(800);
    results.libRows = await ev(() => document.querySelectorAll('#lib-tbody tr[data-key]').length);
    const aiff = await ev(() => djLibrary.all().find(t => t.ext === 'aiff'));
    results.loadAiff = await ev(t => djApp.loadLibraryTrack(t, 'A'), aiff);
    await sleep(5000);
    results.aiffDeck = await ev(() => ({ src: djDecks.D.A.el.src.split('/').pop(), ready: djDecks.D.A.el.readyState, dur: djDecks.D.A.el.duration, wf: !!djDecks.D.A.wf }));
    await ev(() => { document.getElementById('lib-f-compat').click(); });
    await sleep(400);
    results.compatRows = await ev(() => document.querySelectorAll('#lib-tbody tr[data-key]').length);
    await page.screenshot({ path: path.join(OUT, '4-library.png') });

    // --- Armado de set vía API con temas de la biblioteca ---
    const lib = await (await fetch(`${BASE}/api/library`)).json();
    const pick = lib.tracks.slice(0, 20).map((t, i) => ({ id: t.id, bpm: t.bpm, camelot: t.camelot, energy: t.energy, layer: i % 2 ? 'Cimiento' : 'Textura', title: t.title, originalIndex: i }));
    const build = await (await fetch(`${BASE}/api/build_set`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tracks: pick, maxBpmJump: 3 }) })).json();
    results.buildSet = { exact: build.exact, violations: build.violations.length, n: build.order.length, seconds: build.seconds };

    // --- Grabación corta ---
    results.recording = await ev(async () => {
        djEngine.startRecording();
        await new Promise(r => setTimeout(r, 1500));
        const res = await djEngine.stopRecording();
        return { bytes: res.blob.size, type: res.mimeType };
    });

    results.errors = errors;
    console.log(JSON.stringify(results, null, 1));
    await browser.close();
})().catch(async e => { console.error('FALLO', e); console.log(JSON.stringify({ results, errors }, null, 1)); process.exit(1); });
