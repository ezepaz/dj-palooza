// MODO BAJO (ganancias reales), HUD de bajo, hoja para imprimir, VJ, flujo del show,
// biblioteca y atajos de teclado.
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
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-ui'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message + ' @ ' + ((e.stack || '').split('\n').slice(1, 3).join(' | '))));
    page.on('requestfailed', r => { const f = r.failure(); if (!f || !/ERR_ABORTED/.test(f.errorText)) errors.push('requestfailed: ' + r.url() + ' ' + (f && f.errorText)); });
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('dj_palooza_active_track', '4');
        localStorage.removeItem('dj_palooza_bass');
        // sin controlador: acceso MIDI vacío (como Chrome con permiso y nada enchufado)
        navigator.requestMIDIAccess = () => Promise.resolve({ inputs: new Map(), outputs: new Map(), onstatechange: null });
    });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 15000, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(80); } return false; };
    console.log('cargó:', await waitFor(() => window.djApp && window.djDecks && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length && document.getElementById('local-player-a').readyState >= 1, 40000));
    await ev(() => djPilot.setEnabled(false));
    await page.keyboard.press('Space');
    check('ESPACIO arranca la música', await waitFor(() => djDecks.isPlaying('A'), 5000));
    await waitFor(() => djEngine.ctx && djEngine.ctx.currentTime > 0.6, 8000); // que el audio ya esté corriendo

    // ---------------- MODO BAJO con stems: ganancias reales del motor
    const g = () => ev(() => { const d = djEngine.deck('A'); return { stems: d.stems.on, no: +d.gNo.gain.value.toFixed(3), bass: +d.gBass.gain.value.toFixed(3), mode: djEngine.state.bassMode }; });
    const g0 = await g();
    check('deck A con stems (bajo separado)', g0.stems, g0);
    await ev(() => djBass.toggleBassMode());
    await sleep(450);
    const g1 = await g();
    check('MODO BAJO: el bajo original en 0 y el resto igual', g1.mode === 'off' && g1.bass === 0 && Math.abs(g1.no - g0.no) < 0.01, g1);
    await ev(() => { document.getElementById('bh-basslevel').value = '30'; document.getElementById('bh-basslevel').dispatchEvent(new Event('input')); });
    await sleep(450);
    const g15 = await g();
    check('control "dejar un poco de bajo" al 30 %', Math.abs(g15.bass - g0.bass * 0.3) < 0.02, g15);
    await ev(() => { document.getElementById('bh-basslevel').value = '0'; document.getElementById('bh-basslevel').dispatchEvent(new Event('input')); });
    await ev(() => djBass.toggleSolo());
    await sleep(450);
    const g2 = await g();
    check('SOLO BAJO: solo el bajo', g2.mode === 'solo' && g2.no === 0 && g2.bass > 0.5, g2);
    await ev(() => djBass.toggleSolo());
    await sleep(450);
    const g3 = await g();
    check('volver a normal', g3.mode === 'normal' && Math.abs(g3.no - g0.no) < 0.01 && Math.abs(g3.bass - g0.bass) < 0.01, g3);

    // ---------------- HUD de bajo (vive en la vista del show: con la consola abierta queda oculto)
    await ev(() => { document.body.classList.remove('mixer-open'); window.dispatchEvent(new Event('resize')); });
    await sleep(400);
    const hud = () => ev(() => ({ key: document.getElementById('bh-key').textContent.trim(), sub: document.getElementById('bh-key-sub').textContent.trim(), scale: document.getElementById('bh-scale').textContent.trim(), chord: document.getElementById('bh-chord').textContent.trim(), next: document.getElementById('bh-chord-next').textContent.trim(), tab: (() => { const c = document.querySelector('#bh-tab canvas') || document.getElementById('bh-tab'); if (!c || !c.getContext) return document.querySelectorAll('#bh-tab *').length; const x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 16) if (x[i] > 0) n++; return n; })(), strings: document.getElementById('bh-strings').textContent.trim() }));
    const h0 = await hud();
    check('HUD: tonalidad, escala, acorde y tablatura dibujados', h0.key !== '—' && h0.scale.length > 5 && h0.tab > 10, h0);
    await ev(() => document.getElementById('bh-names').click());
    await sleep(300);
    const h1 = await hud();
    check('HUD: nombres C D E en escala y acordes', /^[A-G]/.test(h1.scale) && h0.scale !== h1.scale, { antes: h0.scale, despues: h1.scale, acorde: h1.chord });
    await ev(() => document.getElementById('bh-names').click());
    await ev(() => document.getElementById('bh-strings').click());
    await sleep(300);
    const h2 = await hud();
    check('HUD: bajo de 5 cuerdas', /5/.test(h2.strings), h2.strings);
    await ev(() => document.getElementById('bh-strings').click());
    await page.screenshot({ path: path.join(__dirname, 'ui-hud.png') });

    // ---------------- Hoja de bajo para imprimir
    const popupP = new Promise(res => browser.once('targetcreated', t => res(t.page())));
    await ev(() => djBass.printSheet());
    const pop = await popupP;
    let sheet = null;
    for (let i = 0; i < 60 && pop; i++) {
        sheet = await pop.evaluate(() => ({ sections: document.querySelectorAll('section').length, pres: document.querySelectorAll('pre').length, title: document.title, text: document.body.innerText.slice(0, 300) })).catch(() => null);
        if (sheet && sheet.sections >= 40) break;
        await sleep(500);
    }
    check('hoja de bajo: un bloque por tema con tonalidad, acordes y riffs', sheet && sheet.sections >= 40, sheet && { sections: sheet.sections, riffs: sheet.pres, title: sheet.title });
    if (pop) { await pop.setViewport({ width: 1000, height: 1300 }); await pop.screenshot({ path: path.join(__dirname, 'ui-sheet.png') }); await pop.close(); }

    // ---------------- VJ
    await page.keyboard.press('v');
    await sleep(1500);
    const vj = await ev(() => ({ open: djVj.isOpen(), visible: getComputedStyle(document.getElementById('vj-stage')).display !== 'none' }));
    check('V abre el VJ', vj.open && vj.visible, vj);
    await page.screenshot({ path: path.join(__dirname, 'ui-vj.png') });
    await page.keyboard.press('Escape');
    await sleep(300);
    check('Esc cierra el VJ', !(await ev(() => djVj.isOpen())));

    // ---------------- Flujo del show
    const ci = () => ev(() => djApp.getSetlist().findIndex(t => /animals/i.test(t.title)));
    const c0 = await ci();
    await ev(() => document.getElementById('btn-flow-delay').click());
    await sleep(300);
    const c1 = await ci();
    check('Retrasar: la explosión se corre más tarde', c1 > c0, { antes: c0, despues: c1 });
    await ev(() => document.getElementById('btn-flow-advance').click());
    await sleep(300);
    const c2 = await ci();
    check('Adelantar: vuelve antes', c2 < c1, { antes: c1, despues: c2 });

    // ---------------- Biblioteca
    await page.keyboard.press('l');
    await sleep(500);
    check('L abre la biblioteca', await ev(() => document.body.classList.contains('library-open')));
    const pick = await ev(() => { const cur = djApp.deckTrack('B'); const lib = djLibrary.all().find(l => (!cur || l.title !== cur.title) && l.bpm); return lib ? { id: lib.id, title: lib.title } : null; });
    const r = await ev(id => djApp.loadLibraryTrack(djLibrary.get(id), 'B'), pick.id);
    const loadedB = await waitFor(t => djApp.deckTrack('B') && djApp.deckTrack('B').title === t, 8000, pick.title);
    check('cargar un tema de la biblioteca en el deck B', loadedB, { pick: pick.title, r });
    await sleep(200);
    await page.keyboard.type('xyz'); // escribe en el buscador
    await page.keyboard.press('Escape'); // borra la búsqueda
    const cleared = await ev(() => document.getElementById('lib-search').value === '' && document.body.classList.contains('library-open'));
    await page.keyboard.press('Escape'); // cierra
    await sleep(300);
    check('Esc desde el buscador: borra y después cierra la biblioteca', cleared && !(await ev(() => document.body.classList.contains('library-open'))));

    // ---------------- Consola abierta: decks arriba, lista de temas abajo (en la pantalla del usuario y en la grande)
    const layout = () => ev(() => {
        const R = s => document.querySelector(s).getBoundingClientRect();
        const mixer = R('#mixer-panel'), left = R('.panel-left'), list = R('#setlist-tracks');
        const rows = [...document.querySelectorAll('.track-item')].map(e => e.getBoundingClientRect()).filter(b => b.height > 0 && b.top >= list.top - 1 && b.bottom <= list.bottom + 1);
        const cut = [...document.querySelectorAll('#mixer-panel .mx-btn, #mixer-panel .mx-knob, #mixer-panel .mx-fader, #mixer-panel select')]
            .filter(e => { const b = e.getBoundingClientRect(); return b.height > 0 && (b.bottom > mixer.bottom + 1 || b.top < mixer.top - 1 || b.right > mixer.right + 1); }).length;
        return { debajo: left.top >= mixer.bottom, filas: rows.length, alto: rows.length ? Math.round(rows[0].height) : 0, cortados: cut, entra: left.bottom <= innerHeight + 1 };
    });
    await ev(() => { document.body.classList.add('mixer-open'); window.dispatchEvent(new Event('resize')); });
    await page.setViewport({ width: 1536, height: 704, deviceScaleFactor: 1.25 }); // 1920x1080 al 125 %
    await sleep(600);
    const lay1 = await layout();
    check('consola abierta (1920x1080 al 125 %): lista abajo, 7 temas a la vista, nada cortado', lay1.debajo && lay1.filas >= 7 && lay1.alto <= 30 && lay1.cortados === 0 && lay1.entra, lay1);
    // El mixer va en el medio, entre los dos decks, con los dos canales completos y a la vista
    const mix = await ev(() => {
        const R = e => e.getBoundingClientRect();
        const c = R(document.querySelector('.mx-center')), a = R(document.querySelector('.mx-strip-a')), b = R(document.querySelector('.mx-strip-b'));
        const canal = id => {
            const ch = document.querySelector('.mx-center .mx-chan-' + id);
            if (!ch) return null;
            const perillas = [...ch.querySelectorAll('.mx-knob')].map(k => ({ l: k.querySelector('.mx-knob-label').textContent, w: Math.round(R(k.querySelector('.mx-knob-svg')).width) }));
            const dentro = [...ch.querySelectorAll('.mx-knob, .mx-btn, .mx-fader')].every(e => { const r = R(e); return r.left >= c.left - 1 && r.right <= c.right + 1; });
            return { perillas: perillas.map(p => p.l).join(' '), chica: Math.min(...perillas.map(p => p.w)), cue: !!ch.querySelector('.mx-cue'), fader: Math.round(R(ch.querySelector('.mx-ch-fader')).height), dentro };
        };
        return { enElMedio: c.left >= a.right - 1 && c.right <= b.left + 1, A: canal('a'), B: canal('b') };
    });
    const canalOk = c => !!c && ['TRIM', 'HI', 'MID', 'LOW', 'FILTER'].every(n => c.perillas.split(' ').includes(n)) && c.chica >= 30 && c.cue && c.fader >= 60 && c.dentro;
    check('mixer en el medio: TRIM, HI, MID, LOW, FILTER, CUE y fader de los dos canales, perillas grandes', mix.enElMedio && canalOk(mix.A) && canalOk(mix.B), mix);
    // Cada deck dice qué tiene: título, artista, estado y el tiempo que falta, en grande
    const cab = await ev(() => ['A', 'B'].map(id => {
        const s = document.querySelector('.mx-strip-' + id.toLowerCase()), t = djApp.deckTrack(id) || {};
        const el = c => s.querySelector(c), vis = e => !!e && e.getBoundingClientRect().width > 0;
        const rem = el('.mx-deck-remain');
        return { id, titulo: el('.mx-deck-title').textContent === t.title && vis(el('.mx-deck-title')), artista: el('.mx-deck-artist').textContent === (t.artist || ''),
            estado: el('.mx-deck-role').textContent, tiempo: rem.textContent, grande: parseFloat(getComputedStyle(rem).fontSize) >= 16 && vis(rem) };
    }));
    check('cada deck dice qué tiene: título, artista, estado y el tiempo que falta en grande (sin «60» en los segundos)',
        cab.every(c => c.titulo && c.artista && c.estado && c.grande && /^-\d\d:[0-5]\d\.\d$/.test(c.tiempo)) && cab[0].estado === 'AL AIRE', cab);
    // CUE y PLAY grandes en cada deck, del lado de afuera y CUE arriba de PLAY. Se prenden como en el
    // controlador (PLAY en verde mientras suena, CUE con el deck parado y listo) y PLAY arranca y para el deck
    const grandes = () => ev(() => ['A', 'B'].map(id => {
        const s = document.querySelector('.mx-strip-' + id.toLowerCase()), R = c => s.querySelector(c).getBoundingClientRect();
        const cue = R('.dk-cue'), play = R('.dk-play'), pad = R('.dk-pad'), tr = R('.dk-transport'), sync = R('.dk-sync');
        const area = r => r.width * r.height;
        return {
            id, cue: [Math.round(cue.width), Math.round(cue.height)], play: [Math.round(play.width), Math.round(play.height)], pad: [Math.round(pad.width), Math.round(pad.height)],
            grandes: Math.min(cue.height, play.height) >= 1.8 * pad.height && Math.min(area(cue), area(play)) >= 2.5 * area(pad),
            cueArriba: cue.bottom <= play.top + 1 && Math.abs(cue.left - play.left) < 1, abajo: Math.abs(play.bottom - tr.bottom) < 2,
            afuera: id === 'A' ? Math.abs(cue.left - tr.left) < 2 && cue.right <= sync.left : Math.abs(cue.right - tr.right) < 2 && cue.left >= sync.right,
            luzCue: s.querySelector('.dk-cue').classList.contains('lit'), luzPlay: s.querySelector('.dk-play').classList.contains('active'), suena: djDecks.isPlaying(id),
            centro: { x: (play.left + play.right) / 2, y: (play.top + play.bottom) / 2 },
        };
    }));
    const tp0 = await grandes();
    const luces = (t, id, suena) => { const d = t.find(x => x.id === id); return d.suena === suena && d.luzPlay === suena && d.luzCue === !suena; };
    await page.mouse.click(tp0[1].centro.x, tp0[1].centro.y);
    const tpOn = await waitFor(() => djDecks.isPlaying('B') && document.querySelector('.mx-strip-b .dk-play').classList.contains('active'), 3000);
    const tp1 = await grandes();
    await page.mouse.click(tp0[1].centro.x, tp0[1].centro.y);
    const tpOff = await waitFor(() => !djDecks.isPlaying('B') && document.querySelector('.mx-strip-b .dk-cue').classList.contains('lit'), 3000);
    check('CUE y PLAY grandes en cada deck (del lado de afuera, CUE arriba de PLAY), con luces como el controlador, y PLAY arranca y para el deck',
        tp0.every(t => t.grandes && t.cueArriba && t.abajo && t.afuera) && luces(tp0, 'A', true) && luces(tp0, 'B', false)
        && tpOn && luces(tp1, 'B', true) && luces(tp1, 'A', true) && tpOff,
        { tp0: tp0.map(({ centro, ...t }) => t), clic: { tpOn, tpOff, B: tp1[1] && { suena: tp1[1].suena, luzPlay: tp1[1].luzPlay, luzCue: tp1[1].luzCue } } });
    // El crossfader va abajo del mixer, entre los dos faders de canal, y mueve el motor
    const xfm = await ev(async () => {
        const R = e => e.getBoundingClientRect();
        const xf = document.getElementById('crossfader'), x = R(xf);
        const fa = R(document.querySelector('.mx-chan-a .mx-ch-fader')), fb = R(document.querySelector('.mx-chan-b .mx-ch-fader'));
        const antes = djEngine.state.crossfader;
        xf.value = '200'; xf.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 120));
        const movido = djEngine.state.crossfader;
        xf.value = String(Math.round(antes * 1000)); xf.dispatchEvent(new Event('input', { bubbles: true }));
        return { enMixer: !!xf.closest('.mx-center'), abajo: x.top >= Math.max(fa.bottom, fb.bottom) - 1, entre: x.left < fa.right && x.right > fb.left, movido: +movido.toFixed(3) };
    });
    check('el crossfader está abajo del mixer, entre los dos faders, y mueve el sonido', xfm.enMixer && xfm.abajo && xfm.entre && Math.abs(xfm.movido - 0.2) < 0.01, xfm);
    // Arriba, una sola línea: CUE y PLAY del show, compás y frase, y el piloto con todos sus botones
    const barra = await ev(() => {
        const R = e => e.getBoundingClientRect();
        const ids = ['btn-cue', 'btn-play-pause', 'pl-power', 'pl-ext', 'pl-now', 'pl-skip', 'pl-style', 'pl-bars', 'pl-extbars', 'pl-continue', 'pl-swap', 'pl-tempo'];
        const rs = ids.map(id => R(document.getElementById(id)));
        const mids = rs.filter(r => r.width > 0).map(r => (r.top + r.bottom) / 2);
        return { alto: Math.round(R(document.querySelector('.panel-center')).height), visibles: mids.length, total: ids.length, linea: Math.round(Math.max(...mids) - Math.min(...mids)), compas: !!document.getElementById('abs-bar-num').offsetParent };
    });
    check('arriba una sola línea: CUE y PLAY, compás y frase, y el piloto con todos sus botones', barra.visibles === barra.total && barra.linea <= 12 && barra.alto <= 64 && barra.compas, barra);
    await page.click('#mx-cfg-btn');
    await sleep(250);
    const cfg = await ev(() => {
        const c = document.querySelector('.mx-config').getBoundingClientRect(), p = document.getElementById('mixer-panel').getBoundingClientRect();
        return { abierto: document.querySelector('.mx-master').classList.contains('cfg-open'), dentro: c.height > 0 && c.top >= p.top && c.bottom <= p.bottom, salida: !!document.getElementById('mx-output-mode').offsetParent };
    });
    await page.keyboard.press('Escape');
    await sleep(150);
    const cerrado = await ev(() => !document.querySelector('.mx-master').classList.contains('cfg-open'));
    check('el engranaje del master abre la salida de audio y Esc la cierra', cfg.abierto && cfg.dentro && cfg.salida && cerrado, Object.assign({ cerrado }, cfg));
    await ev(() => djApp.browse(20));
    await sleep(700);
    const sel = await ev(() => { const l = document.getElementById('setlist-tracks').getBoundingClientRect(), s = document.querySelector('.track-item.selected'); if (!s) return null; const b = s.getBoundingClientRect(); return { tema: +s.dataset.index + 1, visible: b.top >= l.top - 1 && b.bottom <= l.bottom + 1 }; });
    check('BROWSE recorre la lista de abajo y el tema elegido queda a la vista', !!sel && sel.visible, sel);
    await page.setViewport({ width: 1600, height: 1000 });
    await sleep(600);
    const lay2 = await layout();
    check('consola abierta (1600x1000): lista abajo con más temas, nada cortado', lay2.debajo && lay2.filas > lay1.filas && lay2.cortados === 0 && lay2.entra, lay2);

    // ---------------- Atajos
    await page.keyboard.press('p');
    check('P prende el piloto', await ev(() => djPilot.isEnabled()));
    await page.keyboard.press('p');
    const xfLugar = () => ev(() => { const xf = document.getElementById('crossfader'); return xf.closest('.mx-center') ? 'mixer' : xf.closest('.transport-center') && xf.offsetParent ? 'arriba' : '?'; });
    await page.keyboard.press('m');
    await sleep(300);
    const mixerOpen = await ev(() => document.body.classList.contains('mixer-open'));
    const xf1 = await xfLugar();
    await page.keyboard.press('m');
    await sleep(300);
    const xf2 = await xfLugar();
    check('M abre y cierra la consola', mixerOpen !== (await ev(() => document.body.classList.contains('mixer-open'))));
    check('el crossfader acompaña a la consola: arriba con la consola cerrada, abajo del mixer con la consola abierta',
        xf1 === (mixerOpen ? 'mixer' : 'arriba') && xf2 === (mixerOpen ? 'arriba' : 'mixer'), { mixerOpen, xf1, xf2 });
    await page.keyboard.press('Space');
    check('ESPACIO pausa', await waitFor(() => !djDecks.isPlaying('A') && !djDecks.isPlaying('B'), 3000));

    console.log('errores de la página:', [...new Set(errors)]);
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
