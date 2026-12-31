// Arranque lento: la biblioteca llega tarde (servidor o compu ocupados). Los decks cargan igual, y cuando
// llega se cargan bien: con el bajo separado (stems) para MODO BAJO y en su compás de entrada con la
// grilla verdadera. Si los moviste antes, quedan donde los dejaste (y tu CUE y tu tempo también); si ya
// sonaban, no se cortan y se arreglan al pararlos. PLAY apretado mientras espera arranca apenas carga.
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); if (!ok) fails++; };
const r3 = v => (typeof v === 'number' ? +v.toFixed(3) : v);

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-arranque'),
    });
    const errors = [];
    let active = '0';

    // Abre la app con la biblioteca demorada libMs milisegundos (null: sin demora)
    async function open(libMs) {
        const page = await browser.newPage();
        page.on('pageerror', e => errors.push('pageerror: ' + e.message));
        await page.evaluateOnNewDocument(a => {
            localStorage.setItem('dj_palooza_active_track', a);
            localStorage.removeItem('dj_palooza_use_stems');
            localStorage.removeItem('dj_palooza_bass');
            navigator.requestMIDIAccess = () => Promise.resolve({ inputs: new Map(), outputs: new Map(), onstatechange: null });
        }, active);
        if (libMs) {
            await page.setRequestInterception(true);
            page.on('request', r => {
                if (new URL(r.url()).pathname === '/api/library') setTimeout(() => r.continue().catch(() => { }), libMs);
                else r.continue().catch(() => { });
            });
        }
        await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
        const ev = (fn, ...a) => page.evaluate(fn, ...a);
        const waitFor = async (fn, ms = 15000, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, arg).catch(() => false)) return true; await sleep(60); } return false; };
        return { page, ev, waitFor };
    }

    // Estado de un deck: audio, stems, posición, CUE y dónde cae su entrada con la grilla verdadera
    const deckState = id => {
        const el = document.getElementById(id === 'A' ? 'local-player-a' : 'local-player-b');
        const t = djApp.deckTrack(id), d = djDecks.D[id];
        const lib = !!(window.djLibrary && djLibrary.all().length);
        const entry = t ? Math.max(1, parseInt(t.entryBar) || 1) : 1;
        const ed = window.djEngine && djEngine.ready ? djEngine.deck(id) : null;
        return {
            lib, title: t && t.title, src: el.getAttribute('src') || '', stems: el.dataset.stems, ready: el.readyState, seeking: el.seeking,
            playing: djDecks.isPlaying(id), pos: djDecks.pos(id), cue: d.cuePoint,
            real: t && lib ? djDecks.barTimeFor(t, entry, null) : null,
            blind: t ? (entry - 1) * 240 / (parseFloat(t.bpmExact || t.bpm) || 120) : null,
            engineStems: ed ? ed.stems.on : null, rate: el.playbackRate, engineRate: ed ? ed.getRate() : null,
            status: document.getElementById('status-text').textContent
        };
    };
    const blindLoaded = id => { const el = document.getElementById(id === 'A' ? 'local-player-a' : 'local-player-b'); return !!(window.djDecks && el.getAttribute('src') && el.readyState >= 1 && !el.seeking && !(window.djLibrary && djLibrary.all().length)); };
    const fixedLoaded = id => { const el = document.getElementById(id === 'A' ? 'local-player-a' : 'local-player-b'); return !!(window.djLibrary && djLibrary.all().length && /\/?stems\//.test(el.getAttribute('src') || '') && el.readyState >= 1 && !el.seeking); };

    // ---------------- Tema de prueba: con stems, y su entrada lejos de la que da la grilla supuesta
    {
        const { page, ev, waitFor } = await open(null);
        await waitFor(() => window.djApp && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length && window.djDecks, 40000);
        const pick = await ev(() => {
            const sl = djApp.getSetlist();
            const has = t => { const l = t && djLibrary.get(t.libraryId); return !!(l && l.stems && l.analyzed); };
            for (let i = 0; i < sl.length - 1; i++) {
                const t = sl[i];
                if (!has(t) || !has(sl[i + 1])) continue;
                const entry = Math.max(1, parseInt(t.entryBar) || 1);
                const blind = (entry - 1) * 240 / (parseFloat(t.bpmExact || t.bpm) || 120);
                const real = djDecks.barTimeFor(t, entry, null);
                if (Math.abs(real - blind) > 0.2 && real > 5) return { i, title: t.title, next: sl[i + 1].title, blind, real };
            }
            return null;
        });
        console.log('tema de prueba:', JSON.stringify(pick));
        await page.close();
        if (!pick) { check('hay un tema con stems para probar', false); await browser.close(); process.exit(1); }
        active = String(pick.i);
    }

    // ---------------- 1) La biblioteca llega a los 5 s y nadie toca nada
    {
        const { page, ev, waitFor } = await open(5000);
        const loaded = await waitFor(blindLoaded, 20000, 'A');
        const a0 = await ev(deckState, 'A');
        console.log('sin biblioteca:', JSON.stringify(a0, (k, v) => r3(v)));
        check('sin la biblioteca, los decks cargan igual (audio original)', loaded && /media\//.test(a0.src) && a0.stems === '0', { src: a0.src, stems: a0.stems });
        const ok = await waitFor(() => { const el = document.getElementById('local-player-a'), b = document.getElementById('local-player-b'); return [el, b].every(x => /stems\//.test(x.getAttribute('src') || '') && x.readyState >= 1 && !x.seeking) && window.djLibrary && djLibrary.all().length; }, 20000);
        await sleep(200);
        const a1 = await ev(deckState, 'A'), b1 = await ev(deckState, 'B');
        console.log('con biblioteca:', JSON.stringify({ a1, b1 }, (k, v) => r3(v)));
        check('cuando llega la biblioteca, el deck A pasa al bajo separado (stems)', ok && /stems\//.test(a1.src) && a1.stems === '1', { src: a1.src, stems: a1.stems });
        check('y el deck B (el próximo) también', /stems\//.test(b1.src) && b1.stems === '1', { src: b1.src, stems: b1.stems });
        check('el deck A queda en su compás de entrada con la grilla verdadera', Math.abs(a1.pos - a1.real) < 0.02, { pos: r3(a1.pos), entrada: r3(a1.real), antes: r3(a0.pos) });
        check('y su CUE también', Math.abs(a1.cue - a1.real) < 0.002, { cue: r3(a1.cue), entrada: r3(a1.real), antes: r3(a0.cue) });
        check('el deck B igual: entrada y CUE con la grilla verdadera', Math.abs(b1.pos - b1.real) < 0.02 && Math.abs(b1.cue - b1.real) < 0.002, { pos: r3(b1.pos), cue: r3(b1.cue), entrada: r3(b1.real) });
        // PLAY: suena con el bajo separado y MODO BAJO lo saca
        await ev(() => { if (window.djPilot) djPilot.setEnabled(false); });
        await page.keyboard.press('Space');
        const playing = await waitFor(() => djDecks.isPlaying('A'), 5000);
        await sleep(500);
        const g = () => ev(() => { const d = djEngine.deck('A'); return { stems: d.stems.on, no: +d.gNo.gain.value.toFixed(3), bass: +d.gBass.gain.value.toFixed(3) }; });
        const g0 = await g();
        await ev(() => djBass.toggleBassMode());
        await sleep(450);
        const g1 = await g();
        await ev(() => djBass.toggleBassMode());
        check('PLAY: suena con el bajo separado y MODO BAJO saca solo el bajo', playing && g0.stems && g1.bass === 0 && Math.abs(g1.no - g0.no) < 0.01, { antes: g0, modoBajo: g1 });
        await page.close();
    }

    // ---------------- 2) Lo movés (posición, CUE y tempo) antes de que llegue la biblioteca
    {
        const { page, ev, waitFor } = await open(5000);
        const loaded = await waitFor(blindLoaded, 20000, 'A');
        const moved = await ev(() => {
            djApp.ensureAudioEngine();
            djEngine.deck('A').setPitch(0.25); // +2 % con el rango de ±8 %
            djDecks.seek('A', 40);
            djDecks.cuePress('A'); // parado: marca el CUE ahí (redondeado al beat)
            return { pos: djDecks.pos('A'), cue: djDecks.D.A.cuePoint, rate: document.getElementById('local-player-a').playbackRate, lib: djLibrary.all().length };
        });
        await sleep(300);
        const ok = loaded && await waitFor(fixedLoaded, 20000, 'A');
        await sleep(300);
        const a = await ev(deckState, 'A');
        console.log('movido:', JSON.stringify({ moved, a }, (k, v) => r3(v)));
        check('lo cargó sin la biblioteca y lo moviste antes de que llegue', loaded && moved.lib === 0);
        check('al llegar la biblioteca pasa al bajo separado (también con el motor ya andando)', ok && a.stems === '1' && a.engineStems === true, { src: a.src, engine: a.engineStems });
        check('queda donde lo dejaste', Math.abs(a.pos - moved.pos) < 0.02, { pos: r3(a.pos), dejado: r3(moved.pos) });
        check('con tu CUE', Math.abs(a.cue - moved.cue) < 0.002, { cue: r3(a.cue), tuyo: r3(moved.cue) });
        check('y con el tempo que le pusiste (+2 %)', Math.abs(a.rate - 1.02) < 0.001 && Math.abs(a.engineRate - 1.02) < 0.001, { reproductor: r3(a.rate), deck: r3(a.engineRate) });
        await page.close();
    }

    // ---------------- 3) Ya sonaba cuando llegó la biblioteca: no se corta, se arregla al pararlo
    {
        const { page, ev, waitFor } = await open(6000);
        const loaded = await waitFor(blindLoaded, 20000, 'A');
        await ev(() => { if (window.djPilot) djPilot.setEnabled(false); });
        await page.keyboard.press('Space');
        const playing = loaded && await waitFor(() => djDecks.isPlaying('A'), 5000);
        const libOk = await waitFor(() => window.djLibrary && djLibrary.all().length, 20000);
        const p0 = await ev(() => djDecks.pos('A'));
        await sleep(1200);
        const a0 = await ev(deckState, 'A');
        check('si ya sonaba cuando llegó la biblioteca, no se corta', playing && libOk && a0.playing && /media\//.test(a0.src) && a0.pos > p0 + 0.8, { src: a0.src, playing: a0.playing, avanzó: r3(a0.pos - p0) });
        await page.keyboard.press('Space'); // pausa general
        await waitFor(() => !djDecks.isPlaying('A'), 3000);
        const stopAt = await ev(() => djDecks.pos('A'));
        const ok = await waitFor(fixedLoaded, 8000, 'A');
        await sleep(300);
        const a1 = await ev(deckState, 'A');
        console.log('sonando:', JSON.stringify({ a0, stopAt, a1 }, (k, v) => r3(v)));
        check('al pararlo pasa al bajo separado', ok && a1.stems === '1' && a1.engineStems === true, { src: a1.src, engine: a1.engineStems });
        check('y queda donde lo paraste', Math.abs(a1.pos - stopAt) < 0.05, { pos: r3(a1.pos), parado: r3(stopAt) });
        check('su CUE pasa a la entrada con la grilla verdadera', Math.abs(a1.cue - a1.real) < 0.002, { cue: r3(a1.cue), entrada: r3(a1.real) });
        await page.keyboard.press('Space');
        const again = await waitFor(() => djDecks.isPlaying('A'), 5000);
        await sleep(300);
        const a2 = await ev(deckState, 'A');
        check('PLAY otra vez: sigue desde ahí, con el bajo separado', again && a2.engineStems === true && a2.pos > stopAt && a2.pos < stopAt + 1.5, { pos: r3(a2.pos), parado: r3(stopAt) });
        await page.close();
    }

    // ---------------- 4) PLAY apretado mientras espera la biblioteca (llega a los 1,5 s)
    {
        const { page, ev, waitFor } = await open(1500);
        const waiting = await waitFor(() => window.djApp && djApp.getSetlist().length > 0 && !djApp.deckTrack('A') && !(window.djLibrary && djLibrary.all().length), 10000);
        await ev(() => { if (window.djPilot) djPilot.setEnabled(false); });
        await page.keyboard.press('Space');
        const st = await ev(() => document.getElementById('status-text').textContent);
        const playing = await waitFor(() => djDecks.isPlaying('A'), 15000);
        const a = await ev(deckState, 'A');
        console.log('play temprano:', JSON.stringify({ st, a }, (k, v) => r3(v)));
        check('PLAY mientras espera: avisa que arranca apenas cargue, y después que está al aire', waiting && /CARGANDO/.test(st) && /AL AIRE/.test(a.status), { antes: st, después: a.status });
        check('y arranca con el bajo separado, desde su compás de entrada', playing && /stems\//.test(a.src) && a.engineStems === true && a.pos >= a.real - 0.05 && a.pos < a.real + 2.5, { src: a.src, pos: r3(a.pos), entrada: r3(a.real) });
        await page.close();
    }

    check('sin errores de página', !errors.length, errors.slice(0, 3));
    console.log('errores de la página:', JSON.stringify(errors));
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
    process.exitCode = fails ? 1 : 0;
})().catch(e => { console.error('FALLO', e); process.exit(1); });
