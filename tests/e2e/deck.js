// Decks como en cabina: CUE que se mantiene apretado (mouse, teclado y WeGO3), CUE + PLAY,
// RELOOP, SLIP, salto de 1 beat, medidor de fase, editor de grilla (y que se guarde), que recargar la
// biblioteca no borre el loop ni el punto de CUE, y que un tema cargado en un deck con el tempo cambiado
// suene a ese tempo.
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); if (!ok) fails++; };

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-deck'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('dj_palooza_active_track', '4');
        localStorage.setItem('dj_palooza_quantize', '1');
        localStorage.removeItem('dj_palooza_controller');
        const input = { id: 'in1', name: 'DDJ-WeGO3', manufacturer: 'Pioneer', state: 'connected', onmidimessage: null };
        const output = { id: 'out1', name: 'DDJ-WeGO3', manufacturer: 'Pioneer', state: 'connected', send: () => { } };
        const access = { inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null, sysexEnabled: false };
        navigator.requestMIDIAccess = () => Promise.resolve(access);
        window.__midi = bytes => input.onmidimessage({ data: Uint8Array.from(bytes) });
    });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 15000, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(60); } return false; };
    console.log('cargó:', await waitFor(() => window.djApp && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length
        && document.getElementById('local-player-a').readyState >= 1 && document.getElementById('local-player-b').readyState >= 1 && djDecks.D.A.info && djDecks.D.B.info, 40000));
    await ev(() => { djPilot.setEnabled(false); document.body.classList.add('mixer-open'); window.dispatchEvent(new Event('resize')); djApp.ensureAudioEngine && djApp.ensureAudioEngine(); });
    await sleep(400);
    const st = id => ev(id => ({ playing: djDecks.isPlaying(id), pos: djDecks.pos(id), cue: djDecks.D[id].cuePoint, hold: !!djDecks.D[id].cueHold }), id);
    const toCue = id => ev(id => { if (djDecks.isPlaying(id)) djDecks.togglePlay(id); djDecks.seek(id, djDecks.D[id].cuePoint); }, id);
    const center = sel => ev(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);

    // ---------------- CUE con el mouse: mantener = preescucha, soltar = vuelve al punto
    await toCue('A');
    await sleep(150);
    const cueA = await center('.dk-cue[data-midi-id="A.cue"]');
    await page.mouse.move(cueA.x, cueA.y);
    await page.mouse.down();
    await sleep(700);
    const held = await st('A');
    check('CUE apretado en el punto: suena (preescucha)', held.playing && held.hold && held.pos > held.cue + 0.2, held);
    await page.mouse.up();
    await sleep(250);
    const rel = await st('A');
    check('al soltar el CUE vuelve al punto y para', !rel.playing && Math.abs(rel.pos - rel.cue) < 0.03, rel);

    // ---------------- CUE + PLAY: sigue sonando al soltar
    await page.mouse.down();
    await sleep(300);
    await ev(() => djDecks.togglePlay('A'));
    await page.mouse.up();
    await sleep(400);
    const kept = await st('A');
    check('CUE apretado + PLAY: al soltar sigue sonando', kept.playing && !kept.hold, kept);

    // ---------------- sonando: CUE vuelve al punto y pausa
    await page.mouse.down(); await sleep(60); await page.mouse.up();
    await sleep(250);
    const back = await st('A');
    check('sonando, CUE vuelve al punto y pausa', !back.playing && Math.abs(back.pos - back.cue) < 0.03, back);

    // ---------------- parado en otro lado: CUE marca ahí el punto (al beat, con quantize)
    const target = await ev(() => { const g = djDecks.deckGrid('A'); const t = djDecks.D.A.cuePoint + 8 * g.beat + 0.07; djDecks.seek('A', t); return t; });
    await sleep(150);
    await page.mouse.down(); await sleep(60); await page.mouse.up();
    await sleep(200);
    const moved = await ev(() => { const g = djDecks.deckGrid('A'); const c = djDecks.D.A.cuePoint; return { cue: c, onBeat: Math.abs(((c - g.offset) / g.beat) - Math.round((c - g.offset) / g.beat)) < 0.01, playing: djDecks.isPlaying('A') }; });
    check('parado fuera del punto: CUE marca uno nuevo en el beat', !moved.playing && moved.onBeat && Math.abs(moved.cue - target) < 0.3, moved);

    // ---------------- teclado: Z se mantiene
    await toCue('A');
    await sleep(150);
    await page.keyboard.down('z');
    await sleep(500);
    const kz = await st('A');
    await page.keyboard.up('z');
    await sleep(250);
    const kz2 = await st('A');
    check('tecla Z mantenida: preescucha y vuelve', kz.playing && !kz2.playing && Math.abs(kz2.pos - kz2.cue) < 0.03, { kz, kz2 });

    // ---------------- WeGO3: nota de CUE apretada y soltada
    await toCue('A');
    await sleep(150);
    await ev(() => window.__midi([0x90, 0x0C, 0x7F]));
    await sleep(500);
    const m1 = await st('A');
    await ev(() => window.__midi([0x90, 0x0C, 0x00]));
    await sleep(250);
    const m2 = await st('A');
    check('WeGO3: CUE mantenido suena y al soltar vuelve', m1.playing && !m2.playing && Math.abs(m2.pos - m2.cue) < 0.03, { m1, m2 });

    // ---------------- recargar la biblioteca no borra loop ni CUE
    await ev(() => { djDecks.togglePlay('A'); });
    await sleep(300);
    await ev(() => djDecks.loopBars('A', 4));
    const before = await ev(() => ({ loop: djDecks.D.A.loop && { ...djDecks.D.A.loop }, cue: djDecks.D.A.cuePoint }));
    await ev(() => djLibrary.reload());
    await sleep(300);
    const after = await ev(() => ({ loop: djDecks.D.A.loop && { ...djDecks.D.A.loop }, cue: djDecks.D.A.cuePoint }));
    check('recargar la biblioteca no corta el loop ni mueve el CUE', !!after.loop && after.loop.start === before.loop.start && after.cue === before.cue, { before, after });

    // ---------------- EXIT y RELOOP
    await ev(() => djDecks.loopExit('A'));
    await sleep(200);
    const exitTxt = await ev(() => djDecks.D.A.ui.exit.textContent);
    check('sin loop, el botón dice RELOOP', exitTxt === 'RELOOP', exitTxt);
    await ev(() => djDecks.D.A.ui.exit.click());
    await sleep(200);
    const re = await ev(() => ({ loop: djDecks.D.A.loop && { ...djDecks.D.A.loop }, txt: djDecks.D.A.ui.exit.textContent }));
    check('RELOOP vuelve a activar el mismo loop', re.loop && Math.abs(re.loop.start - before.loop.start) < 1e-6 && re.txt === 'EXIT', re);
    await ev(() => djDecks.loopExit('A'));
    await ev(() => { if (djDecks.isPlaying('A')) djDecks.togglePlay('A'); });

    // ---------------- SLIP: al salir del loop el tema sigue donde tendría que estar
    await ev(() => { djDecks.setSlip(false); djDecks.seek('A', djDecks.barTimeFor(djDecks.D.A.track, 9, 'A')); if (!djDecks.isPlaying('A')) djDecks.togglePlay('A'); });
    await sleep(900);
    await ev(() => document.getElementById('dk-slip').click());
    const s0 = await ev(() => { const r = { pos: djDecks.pos('A'), t: performance.now(), rate: djEngine.deck('A').getRate(), slip: djDecks.slip() }; document.querySelector('.dk-loop[data-midi-id="A.loop.1"]').click(); return r; });
    await sleep(4500);
    const inLoop = await ev(() => ({ loop: !!djDecks.D.A.loop, pos: djDecks.pos('A'), slipPos: djDecks.slipPos('A') }));
    await ev(() => djDecks.D.A.ui.exit.click());
    await sleep(500);
    const s2 = await ev(() => ({ pos: djDecks.pos('A'), t: performance.now(), loop: !!djDecks.D.A.loop }));
    const want = s0.pos + (s2.t - s0.t) / 1000 * s0.rate;
    check('SLIP prendido: con el loop puesto el tema sigue corriendo por abajo', s0.slip && inLoop.loop && inLoop.slipPos > inLoop.pos + 1, inLoop);
    check('...y al salir vuelve justo donde tendría que estar', !s2.loop && Math.abs(s2.pos - want) < 0.1, { pos: +s2.pos.toFixed(3), want: +want.toFixed(3) });
    await ev(() => document.getElementById('dk-slip').click());
    await ev(() => document.querySelector('.dk-loop[data-midi-id="A.loop.1"]').click());
    const l0 = await ev(() => ({ start: djDecks.D.A.loop.start, end: djDecks.D.A.loop.end }));
    await sleep(3000);
    await ev(() => djDecks.D.A.ui.exit.click());
    await sleep(400);
    const l1 = await ev(() => ({ pos: djDecks.pos('A'), loop: !!djDecks.D.A.loop, slip: djDecks.slip() }));
    check('SLIP apagado: al salir sigue desde el loop, como siempre', !l1.slip && !l1.loop && l1.pos > l0.start && l1.pos < l0.end + 1, { ...l0, pos: l1.pos });
    await ev(() => { if (djDecks.isPlaying('A')) djDecks.togglePlay('A'); });

    // ---------------- salto de 1 beat
    await ev(() => { const s = document.getElementById('dk-jump-bars'); s.value = '0.25'; s.dispatchEvent(new Event('change')); });
    const j0 = await ev(() => { djDecks.seek('A', djDecks.D.A.cuePoint); return djDecks.pos('A'); });
    await sleep(100);
    await ev(() => document.querySelector('.dk-jump[data-midi-id="A.jump.fwd"]').click());
    await sleep(200);
    const j1 = await ev(() => ({ pos: djDecks.pos('A'), beat: djDecks.deckGrid('A').beat, jb: djDecks.jumpBars() }));
    check('SALTO de 1 beat', j1.jb === 0.25 && Math.abs(j1.pos - j0 - j1.beat) < 0.02, { j0, ...j1 });
    await ev(() => { const s = document.getElementById('dk-jump-bars'); s.value = '4'; s.dispatchEvent(new Event('change')); });

    // ---------------- medidor de fase
    await ev(() => {
        djDecks.seek('A', djDecks.D.A.cuePoint); djDecks.seek('B', djDecks.D.B.cuePoint);
        djDecks.togglePlay('A'); djDecks.togglePlay('B');
    });
    await sleep(500);
    await ev(() => djDecks.setSync('B', true));
    await sleep(3000);
    const ph1 = await ev(() => ({ p: djDecks.phaseInfo(), txt: document.getElementById('dk-phase-val').textContent }));
    check('fase con SYNC: el medidor marca casi 0', ph1.p && ph1.p.playing && Math.abs(ph1.p.ms) < 12 && /ms/.test(ph1.txt), ph1);
    await ev(() => { djDecks.setSync('B', false); djDecks.seek('B', djDecks.pos('B') + 0.07 * djEngine.deck('B').getRate(), { compensate: true }); });
    await sleep(900);
    const ph2 = await ev(() => ({ p: djDecks.phaseInfo(), txt: document.getElementById('dk-phase-val').textContent }));
    // El salto real depende de la demora del navegador (con la compu cargada cae 20 ms o más antes o
    // después): se pide que el medidor muestre a B claramente adelante, no un número exacto.
    check('B adelantado ~70 ms: el medidor lo muestra adelante', ph2.p && ph2.p.ms > 25 && ph2.p.ms < 140 && /\+/.test(ph2.txt), ph2);
    await ev(() => { djDecks.togglePlay('B'); djDecks.togglePlay('A'); });
    await sleep(200);

    // ---------------- editor de grilla
    await ev(() => document.getElementById('dk-grid-edit').click());
    const visible = await ev(() => !document.querySelector('.dk-grid-tools[data-deck="A"]').hidden);
    check('GRILLA muestra el editor en los decks', visible);
    const g0 = await ev(() => { const g = djDecks.deckGrid('A'); return { bpm: g.bpm, off: g.offset, beat: g.beat, libId: djDecks.D.A.libId }; });
    const act = g => ev(g => document.querySelector(`.dk-grid-tools[data-deck="A"] [data-g="${g}"]`).click(), g);
    const grid = () => ev(() => { const g = djDecks.deckGrid('A'); return { bpm: g.bpm, off: g.offset }; });
    // Sin dar la vuelta al compás: el compás 1 (y los compases marcados) quedan donde estaban
    await act('later');
    let g = await grid();
    check('› corre la grilla 5 ms', Math.abs(g.off - (g0.off + 0.005)) < 0.0002, { g0, g });
    await act('half');
    g = await grid();
    check('½ BEAT corre la grilla medio beat', Math.abs(g.off - (g0.off + 0.005 + g0.beat / 2)) < 0.0003, g);
    await act('mul2');
    g = await grid();
    check('×2 dobla el BPM', Math.abs(g.bpm - g0.bpm * 2) < 0.002, g);
    await act('div2');
    g = await grid();
    check('÷2 lo vuelve', Math.abs(g.bpm - g0.bpm) < 0.002, g);
    await sleep(1100);
    const saved = await ev(async id => (await (await fetch(`api/track/${id}`)).json()), g0.libId);
    check('la grilla editada se guarda en la biblioteca', Math.abs(saved.gridOffset - g.off) < 0.0002 && Math.abs(saved.bpm - g.bpm) < 0.002, { bpm: saved.bpm, off: saved.gridOffset });
    await ev(() => { const g = djDecks.deckGrid('A'); djDecks.seek('A', g.offset + 5 * g.beat + 0.01); });
    await sleep(150);
    await act('one');
    g = await grid();
    const one = await ev(() => { const g = djDecks.deckGrid('A'); const b = (djDecks.pos('A') - g.offset) / g.beat; return { b, inBar: ((Math.round(b) % 4) + 4) % 4 }; });
    check('EL 1 ACÁ: el beat del cabezal pasa a ser el 1', one.inBar === 0, one);
    await act('undo');
    g = await grid();
    check('DESHACER vuelve a la grilla de antes', Math.abs(g.bpm - g0.bpm) < 0.002 && Math.abs(g.off - g0.off) < 0.0002, { g0, g });
    // Correrla hasta antes del arranque del audio: queda negativa, sin saltar al compás siguiente
    const presses = Math.max(1, Math.ceil((g0.off + 0.0001) / 0.005) + 1);
    for (let i = 0; i < presses; i++) await act('earlier');
    g = await grid();
    check('‹ hasta antes del arranque: el compás 1 no salta', g.off < 0 && Math.abs(g.off - (g0.off - presses * 0.005)) < 0.0003, { g0, g, presses });
    await act('undo');
    g = await grid();
    check('...y DESHACER la vuelve', Math.abs(g.off - g0.off) < 0.0002, { g0, g });
    await sleep(1100);
    const restored = await ev(async id => (await (await fetch(`api/track/${id}`)).json()), g0.libId);
    check('...y queda guardada como estaba', Math.abs(restored.gridOffset - g0.off) < 0.0002 && Math.abs(restored.bpm - g0.bpm) < 0.002, { bpm: restored.bpm, off: restored.gridOffset });
    await ev(() => document.getElementById('dk-grid-edit').click());

    // ---------------- historial: 30 s sonando en el master cuenta una reproducción
    const libA = await ev(() => djDecks.D.A.libId);
    const n0 = (await ev(async () => (await (await fetch('api/history')).json()).history.length));
    await ev(() => {
        djDecks.seek('A', djDecks.D.A.cuePoint);
        djEngine.deck('A').setFader(1);
        if (djApp.setCrossfader) djApp.setCrossfader(0); else djEngine.setCrossfader(0);
        djDecks.togglePlay('A');
    });
    const logged = await waitFor(n => fetch('api/history').then(r => r.json()).then(j => j.history.length > n), 40000, n0);
    const h0 = await ev(async () => (await (await fetch('api/history')).json()).history[0]);
    check('30 s sonando en el master: queda en el historial', logged && h0.trackId === libA && h0.deck === 'A', h0);
    await ev(() => { if (djDecks.isPlaying('A')) djDecks.togglePlay('A'); });

    // ---------------- tempo: cargar otro tema en un deck con el tempo cambiado. El tema nuevo va a ese
    // tempo, el que muestra la pantalla (antes el reproductor volvía a 1 y la pantalla seguía en +2 %)
    const lt = await ev(() => {
        if (djDecks.isPlaying('B')) djDecks.togglePlay('B');
        const ed = djEngine.deck('B');
        ed.setPitchRange(8);
        ed.setPitch(0.25); // +2 %
        const on = [djDecks.D.A.libId, djDecks.D.B.libId];
        const lib = djLibrary.all().find(l => l.stems && !l.missing && !on.includes(l.id) && (l.duration || 0) > 60);
        const r = lib ? djApp.loadLibraryTrack(lib, 'B') : null;
        return { title: lib && lib.title, ok: !!(r && r.ok), before: document.getElementById('local-player-b').playbackRate };
    });
    const ltLoaded = lt.ok && await waitFor(title => {
        const t = djApp.deckTrack('B'), el = document.getElementById('local-player-b');
        return t && t.title === title && el.readyState >= 1 && djDecks.D.B.track === t;
    }, 15000, lt.title);
    await sleep(600);
    const lr = await ev(() => {
        const el = document.getElementById('local-player-b'), ed = djEngine.deck('B');
        return { rate: el.playbackRate, deck: ed.getRate(), keylock: ed.state.keylock, pp: el.preservesPitch, shown: document.getElementById('mx-pitch-B').textContent, stems: el.dataset.stems };
    });
    check('tempo en +2 % y cargar otro tema: el reproductor va a 1,02, como dice la pantalla',
        ltLoaded && Math.abs(lr.rate - 1.02) < 0.0005 && Math.abs(lr.deck - 1.02) < 0.0005 && lr.shown === '+2.0%' && lr.pp === lr.keylock, { ...lt, ...lr });
    const sp = await ev(async () => {
        const el = document.getElementById('local-player-b');
        const wait = ms => new Promise(r => setTimeout(r, ms));
        djDecks.togglePlay('B');
        const c0 = el.currentTime, t0 = performance.now();
        while (performance.now() - t0 < 4000 && !(el.currentTime > c0 + 0.15)) await wait(50); // que arranque de verdad
        await wait(300);
        const xs = [], ys = [];
        for (let i = 0; i < 30; i++) { xs.push(performance.now() / 1000); ys.push(el.currentTime); await wait(100); }
        djDecks.togglePlay('B');
        const n = xs.length, mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
        let sxy = 0, sxx = 0;
        for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
        return { speed: +(sxy / sxx).toFixed(4), rate: el.playbackRate };
    });
    check('...y suena a ese tempo de verdad (medido)', Math.abs(sp.speed - 1.02) < 0.008, sp);
    await ev(() => djEngine.deck('B').setPitch(0));
    const r0 = await ev(() => document.getElementById('local-player-b').playbackRate);
    check('0 % lo vuelve al tempo original', Math.abs(r0 - 1) < 0.0001, r0);

    check('sin errores en la página', errors.length === 0, errors.slice(0, 5));
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
    process.exitCode = fails ? 1 : 0;
})().catch(e => { console.error('FALLA', e); process.exit(1); });
