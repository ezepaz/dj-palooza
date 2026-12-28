// Controlador DDJ-WeGO3 simulado de punta a punta: se reemplaza el acceso MIDI del navegador
// por un WeGO3 falso (entrada + salida de luces) y se prueba cada grupo de controles.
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
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-midi'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('dj_palooza_active_track', '4');
        localStorage.removeItem('dj_palooza_controller');
        window.__sent = [];
        const input = { id: 'in1', name: 'DDJ-WeGO3', manufacturer: 'Pioneer', state: 'connected', onmidimessage: null };
        const output = { id: 'out1', name: 'DDJ-WeGO3', manufacturer: 'Pioneer', state: 'connected', send: d => window.__sent.push(Array.from(d)) };
        const access = { inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null, sysexEnabled: false };
        navigator.requestMIDIAccess = () => Promise.resolve(access);
        window.__midi = bytes => input.onmidimessage({ data: Uint8Array.from(bytes) });
    });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 15000, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(80); } return false; };
    await waitFor(() => window.djApp && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length && document.getElementById('local-player-a').readyState >= 1 && document.getElementById('local-player-b').readyState >= 1);
    await ev(() => { djPilot.setEnabled(false); });
    const send = async (...msgs) => { for (const m of msgs) { await ev(b => window.__midi(b), m); await sleep(25); } };
    const press = async (st, note) => send([st, note, 0x7F], [st, note, 0x00]);
    const last = () => ev(() => { const r = document.querySelector('#mm-log div b'); return r ? r.textContent : null; });

    // Conexión
    const ports = await ev(() => djController.ports());
    const badge = await ev(() => document.getElementById('midi-status').textContent.trim());
    check('detecta el DDJ-WeGO3 con su mapa y la salida de luces', ports.length === 1 && ports[0].wego && ports[0].leds, { ports, badge });
    await ev(() => djController.toggleMonitor(true));

    // PLAY A desde el controlador (sin clic en pantalla)
    await press(0x90, 0x0B);
    const playing = await waitFor(() => djDecks.isPlaying('A'), 5000);
    check('PLAY A arranca el deck A', playing, await last());
    await sleep(300);

    // Luces: PLAY A prendido
    const ledPlay = await waitFor(() => window.__sent.some(m => m[0] === 0x90 && m[1] === 0x0B && m[2] === 0x7F), 2000);
    check('luz de PLAY A prendida', ledPlay);

    // Crossfader 14 bits y toma suave
    await send([0xB6, 0x1F, 0x00], [0xB6, 0x3F, 0x00]);
    let xf = await ev(() => djEngine.state.crossfader);
    check('crossfader a la izquierda', xf < 0.01, xf);
    await ev(() => djApp.setCrossfader(1)); // lo mueve "el piloto"
    await send([0xB6, 0x1F, 0x0D]); // físico en ~0,1
    xf = await ev(() => djEngine.state.crossfader);
    check('toma suave: el crossfader físico lejos no salta', Math.abs(xf - 1) < 0.01, { xf, msg: await last() });
    await send([0xB6, 0x1F, 0x7C]); // físico en ~0,98: lo agarra
    xf = await ev(() => djEngine.state.crossfader);
    check('toma suave: al llegar a la posición actual toma el control', Math.abs(xf - 0.976) < 0.02, xf);
    await send([0xB6, 0x1F, 0x00], [0xB6, 0x3F, 0x00]);

    // EQ y fader de canal
    await send([0xB6, 0x07, 0x40], [0xB6, 0x27, 0x00]);
    const hi = await ev(() => djEngine.deck('A').state.hi);
    check('EQ HI A al centro (14 bits)', Math.abs(hi - 0.5) < 0.01, hi);
    await send([0xB6, 0x0F, 0x00]);
    const low = await ev(() => djEngine.deck('A').state.low);
    check('EQ LOW A al mínimo', low < 0.01, low);
    await send([0xB6, 0x0F, 0x40]);
    await send([0xB6, 0x13, 0x20]);
    const fader = await ev(() => djEngine.deck('A').state.fader);
    check('fader A', Math.abs(fader - 0.25) < 0.01, fader);
    await send([0xB6, 0x13, 0x7F], [0xB6, 0x33, 0x7F]);

    // Tempo (14 bits) y SYNC
    await send([0xB0, 0x00, 0x50], [0xB0, 0x20, 0x00]);
    const pitch = await ev(() => djEngine.deck('A').state.pitch);
    check('tempo A', Math.abs(pitch - 0.25) < 0.01, pitch);
    await send([0xB0, 0x00, 0x40], [0xB0, 0x20, 0x00]);
    await press(0x91, 0x58);
    const syncB = await ev(() => djDecks.D.B.sync);
    check('SYNC B', syncB, await last());
    await press(0x91, 0x5C);
    const syncOff = await ev(() => !djDecks.D.B.sync && djEngine.deck('B').state.pitch === 0);
    check('SHIFT+SYNC B: tempo original', syncOff);

    // Navegar y cargar
    const before = await ev(() => djApp.state().cursor);
    await send([0xB6, 0x40, 0x01], [0xB6, 0x40, 0x01]);
    const after = await ev(() => djApp.state().cursor);
    check('BROWSE mueve la selección del setlist', after !== before, { before, after });
    const selTitle = await ev(() => { const st = djApp.state(); return djApp.getSetlist()[st.cursor].title; });
    await press(0x96, 0x47); // LOAD B
    const loadedB = await waitFor(t => djApp.deckTrack('B') && djApp.deckTrack('B').title === t, 8000, selTitle);
    check('LOAD B carga el tema elegido en B', loadedB, selTitle);

    // Hot cues: poner, saltar, borrar
    await press(0x90, 0x2E);
    let cues = await ev(() => djDecks.D.A.cues.map(c => c.slot));
    check('HOT CUE 1 A se marca', cues.includes(0), cues);
    await press(0x90, 0x5F);
    cues = await ev(() => djDecks.D.A.cues.map(c => c.slot));
    check('SHIFT+HOT CUE 1 A se borra', !cues.includes(0), cues);

    // Loops
    await press(0x90, 0x14);
    let loop = await ev(() => djDecks.D.A.loop && djDecks.D.A.loop.bars);
    check('LOOP = 1 compás', loop === 1, loop);
    await press(0x90, 0x13);
    loop = await ev(() => djDecks.D.A.loop && djDecks.D.A.loop.bars);
    check('LOOP ×2', loop === 2, loop);
    await press(0x90, 0x12);
    loop = await ev(() => djDecks.D.A.loop && djDecks.D.A.loop.bars);
    check('LOOP ½', loop === 1, loop);
    const ledLoop = await waitFor(() => window.__sent.some(m => m[0] === 0x90 && m[1] === 0x14 && m[2] === 0x7F), 1500);
    check('luz de LOOP prendida', ledLoop);
    await press(0x90, 0x14);
    loop = await ev(() => !!djDecks.D.A.loop);
    check('LOOP otra vez: sale del loop', !loop);

    // Pads: EXTENDER y MODO BAJO
    await press(0x90, 0x3C);
    check('pad 1: EXTENDER', await ev(() => !!djPilot.extending()), await last());
    await press(0x90, 0x3C);
    await waitFor(() => !djPilot.extending(), 20000);
    check('pad 1 otra vez: suelta el EXTENDER', await ev(() => !djPilot.extending()));
    await press(0x90, 0x42);
    check('pad 4: MODO BAJO (saca el bajo original)', await ev(() => djEngine.state.bassMode === 'off'));
    const ledBass = await waitFor(() => window.__sent.some(m => m[0] === 0x90 && m[1] === 0x42 && m[2] === 0x7F), 1500);
    check('luz del pad MODO BAJO', ledBass);
    await press(0x90, 0x42);
    check('pad 4 otra vez: vuelve el bajo', await ev(() => djEngine.state.bassMode !== 'off'));

    // FX
    await press(0x94, 0x43);
    check('FX1: ECO A', await ev(() => djEngine.deck('A').state.echo));
    await press(0x94, 0x43);
    await press(0x94, 0x44);
    check('FX2: REVERB A', await ev(() => djEngine.deck('A').state.reverb));
    await press(0x94, 0x44);
    await press(0x94, 0x4E);
    check('SHIFT+FX2: SOLO BAJO', await ev(() => djEngine.state.bassMode === 'solo'));
    await press(0x94, 0x4E);

    // SHIFT + LOOP = EXTENDER
    await send([0x96, 0x4F, 0x7F]);
    await press(0x90, 0x14);
    await send([0x96, 0x4F, 0x00]);
    check('SHIFT+LOOP: EXTENDER', await ev(() => !!djPilot.extending()));
    await ev(() => djPilot.toggleExtender());
    await waitFor(() => !djPilot.extending(), 20000);

    // Auriculares
    await press(0x96, 0x54);
    check('CUE de auriculares A', await ev(() => djEngine.deck('A').state.cue));
    await press(0x96, 0x54);

    // Jog con el tema sonando a velocidad 1 (keylock): empuja hacia adelante sin saltar para atrás
    await ev(() => { djDecks.setSync('A', false); djEngine.deck('A').setPitch(0); djEngine.deck('A').setKeylock(true); });
    await sleep(1500);
    const measure = () => ev(() => ({ t: performance.now(), p: djDecks.pos('A'), r: djEngine.deck('A').getRate() }));
    const a0 = await measure();
    await sleep(400);
    const a1 = await measure();
    for (let i = 0; i < 15; i++) { await ev(() => window.__midi([0xB0, 0x21, 0x43])); await sleep(20); }
    await sleep(400);
    const a2 = await measure();
    const drift0 = (a1.p - a0.p) - (a1.t - a0.t) / 1000 * a0.r;
    const shift = ((a2.p - a1.p) - (a2.t - a1.t) / 1000 * a1.r) * 1000;
    check('jog hacia adelante adelanta la fase (sin salto de ~20 ms para atrás)', shift > 3 && shift < 60, { adelantoMs: +shift.toFixed(1), derivaSinJogMs: +(drift0 * 1000).toFixed(1) });
    const b1 = await measure();
    for (let i = 0; i < 15; i++) { await ev(() => window.__midi([0xB0, 0x21, 0x3D])); await sleep(20); }
    await sleep(400);
    const b2 = await measure();
    const back = ((b2.p - b1.p) - (b2.t - b1.t) / 1000 * b1.r) * 1000;
    check('jog hacia atrás atrasa la fase', back < -3 && back > -60, { atrasoMs: +back.toFixed(1) });

    // PLAY otra vez: pausa; luz apagada
    await press(0x90, 0x0B);
    check('PLAY A otra vez: pausa', await waitFor(() => !djDecks.isPlaying('A'), 3000));
    const ledOff = await waitFor(() => { const m = window.__sent.filter(x => x[0] === 0x90 && x[1] === 0x0B); return m.length && m[m.length - 1][2] === 0; }, 1500);
    check('luz de PLAY A apagada', ledOff);

    // Monitor MIDI
    const mon = await ev(() => document.querySelectorAll('#mm-log div').length);
    check('el monitor MIDI muestra los mensajes', mon > 10, mon);
    await page.screenshot({ path: path.join(__dirname, 'midi.png') });

    console.log('errores de la página:', errors);
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
