// Prueba de MIDI Learn, corrección manual y armado de set desde la UI
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required'], userDataDir: path.join(__dirname, 'profile2'),
        defaultViewport: { width: 1600, height: 1000 }
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(BASE + '/index.html');
    await page.evaluate(() => { localStorage.setItem('dj_palooza_auth', 'true'); localStorage.removeItem('dj_palooza_midi_map'); });
    await page.reload();
    await page.waitForFunction(() => window.djLibrary && djLibrary.all().length && djApp.getSetlist().length, { timeout: 20000 });
    await page.mouse.click(800, 30);
    await sleep(1500);
    const r = {};

    // MIDI LEARN: asignar CC 20 canal 1 a la perilla HI del deck A
    r.learn = await page.evaluate(() => {
        djMidi.setLearning(true);
        const knob = document.querySelector('[data-midi-id="A.eq.hi"]');
        knob.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        const consumed = djMidi.handle([0xB0, 20, 64]);
        djMidi.setLearning(false);
        djMidi.handle([0xB0, 20, 127]);
        const hiAfter = djEngine.deck('A').state.hi;
        // Botón: nota 40 canal 2 -> hot cue 1 deck B
        djMidi.setLearning(true);
        document.querySelector('[data-midi-id="B.loop.4"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        djMidi.handle([0x91, 40, 127]);
        djMidi.setLearning(false);
        const unmapped = djMidi.handle([0xB0, 99, 10]);
        return { consumed, hiAfter, list: djMidi.list(), unmapped, targets: Object.keys(djMidi.targets).length };
    });
    r.buttonMidi = await page.evaluate(async () => {
        djMidi.handle([0x91, 40, 127]);
        await new Promise(r => setTimeout(r, 200));
        return { loopB: djDecks.D.B.loop && djDecks.D.B.loop.bars };
    });

    // Corrección manual de BPM vía API y reflejo en la biblioteca
    const id = await page.evaluate(() => djLibrary.all()[0].id);
    await fetch(`${BASE}/api/track/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bpm: 64.5, camelot: '8A', key: 'Am' }) });
    let t = await (await fetch(`${BASE}/api/track/${id}`)).json();
    r.manual = { bpm: t.bpm, camelot: t.camelot, key: t.key };
    await fetch(`${BASE}/api/track/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bpm: null, camelot: null, key: null }) });
    t = await (await fetch(`${BASE}/api/track/${id}`)).json();
    r.reverted = { bpm: t.bpm, camelot: t.camelot };

    // Playlist + armar set desde la UI
    const pl = await (await fetch(`${BASE}/api/playlists`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '_prueba_e2e', trackIds: (await (await fetch(`${BASE}/api/library`)).json()).tracks.slice(0, 15).map(x => x.id) }) })).json();
    await page.evaluate(() => djLibrary.reload());
    await page.evaluate(() => djLibrary.open());
    await sleep(500);
    await page.evaluate(() => fetch('api/playlists').then(r => r.json()));
    await page.reload();
    await page.waitForFunction(() => window.djLibrary && djLibrary.all().length, { timeout: 20000 });
    await page.evaluate(() => djLibrary.open());
    await sleep(800);
    await page.evaluate(name => {
        const item = Array.from(document.querySelectorAll('.lib-side-item')).find(n => n.textContent.includes(name));
        item.click();
    }, '_prueba_e2e');
    await sleep(300);
    await page.evaluate(() => document.querySelector('[data-act="build"]').click());
    await sleep(6000);
    r.uiBuild = await page.evaluate(() => document.getElementById('lib-statusbar').textContent);
    await page.screenshot({ path: path.join(__dirname, '5-build.png') });
    await fetch(`${BASE}/api/playlists/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: pl.id }) });

    r.errors = errors;
    console.log(JSON.stringify(r, null, 1));
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
