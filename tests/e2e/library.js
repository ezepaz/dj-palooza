// Biblioteca: lo guardado de rekordbox, columnas de género y estrellas, color del tema, búsqueda
// ampliada y agregar/sacar una carpeta que rekordbox conocía (los temas entran con sus datos).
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
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-library'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('dialog', d => d.accept());
    await page.evaluateOnNewDocument(() => {
        navigator.requestMIDIAccess = () => Promise.resolve({ inputs: new Map(), outputs: new Map(), onstatechange: null });
    });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 15000, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
    console.log('cargó:', await waitFor(() => window.djApp && window.djLibrary && djLibrary.all().length, 40000));
    await ev(() => djPilot.setEnabled(false));
    const total0 = await ev(() => djLibrary.all().length);

    // ---------------- abrir la biblioteca: estado de rekordbox
    await page.keyboard.press('l');
    check('se abre la biblioteca con L', await waitFor(() => document.body.classList.contains('library-open'), 3000));
    const rbOk = await waitFor(() => /Guardados/.test(document.getElementById('lib-rb-status').textContent), 8000);
    const rb = await ev(async () => (await fetch('api/rekordbox/status')).json());
    check('muestra los temas de rekordbox guardados', rbOk && rb.stored > 0, { stored: rb.stored, inLibrary: rb.inLibrary });
    check('ninguno de los guardados es de fábrica', !(rb.folders || []).some(f => /rekordbox[\\/]sampler|demo tracks/i.test(f.path)));
    const heads = await ev(() => [...document.querySelectorAll('#lib-thead th')].map(th => th.dataset.k));
    check('columnas de género y estrellas', heads.includes('genre') && heads.includes('rating'), heads);

    // ---------------- estrellas y color en la primera fila
    const first = await ev(() => { const tr = document.querySelector('#lib-tbody tr[data-key]'); return tr && tr.dataset.key; });
    const libTrack = id => ev(async id => ((await (await fetch('api/library')).json()).tracks || []).find(t => t.id === id), id);
    const before = await libTrack(first);
    await ev(k => document.querySelector(`#lib-tbody tr[data-key="${k}"] [data-star="3"]`).click(), first);
    check('clic en la 3.ª estrella guarda 3 estrellas', await waitFor(k => (djLibrary.get(k) || {}).rating === 3, 5000, first));
    check('...y quedan en la base', ((await libTrack(first)) || {}).rating === 3);
    check('se ven 3 estrellas encendidas', (await ev(k => document.querySelectorAll(`#lib-tbody tr[data-key="${k}"] .star.on`).length, first)) === 3);
    await ev(k => document.querySelector(`#lib-tbody tr[data-key="${k}"] [data-star="3"]`).click(), first);
    check('otro clic en la misma estrella las saca', await waitFor(k => !(djLibrary.get(k) || {}).rating, 5000, first));
    const c0 = await ev(k => (djLibrary.get(k) || {}).color || '', first);
    await ev(k => document.querySelector(`#lib-tbody tr[data-key="${k}"] [data-color]`).click(), first);
    check('clic en el color cambia el color del tema', await waitFor(([k, c]) => ((djLibrary.get(k) || {}).color || '') !== c, 5000, [first, c0]));
    // dejar todo como estaba
    await ev(async ([k, r, c]) => fetch(`api/track/${k}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating: r || null, color: c || null, _reanalyzeBass: false }) }), [first, before.rating, before.color]);
    await ev(() => djLibrary.reload());

    // ---------------- búsqueda por género, álbum o sello
    const withMeta = await ev(() => djLibrary.all().find(t => t.genre || t.album || t.label));
    if (withMeta) {
        const word = withMeta.genre || withMeta.album || withMeta.label;
        await ev(w => { const b = document.getElementById('lib-search'); b.value = w; b.dispatchEvent(new Event('input')); }, word);
        const n = await ev(() => document.querySelectorAll('#lib-tbody tr[data-key]').length);
        check(`buscar «${word}» encuentra temas por sus datos`, n > 0 && n <= total0, n);
        await ev(() => { const b = document.getElementById('lib-search'); b.value = ''; b.dispatchEvent(new Event('input')); });
    } else console.log('(ningún tema con género/álbum/sello: no se prueba esa búsqueda)');

    // ---------------- agregar la carpeta más grande que rekordbox conocía y sacarla
    const root = (rb.roots || []).filter(r => r.exists && r.count > r.inLibrary).sort((a, b) => (b.count - b.inLibrary) - (a.count - a.inLibrary))[0];
    if (root) {
        const rbBefore = await ev(() => djLibrary.all().filter(t => t.fromRekordbox).length);
        await ev(p => [...document.querySelectorAll('[data-addroot]')].find(b => b.dataset.addroot === p).click(), root.path);
        const added = await waitFor(() => /temas nuevos/.test(document.getElementById('lib-statusbar').textContent), 180000);
        const msg = await ev(() => document.getElementById('lib-statusbar').textContent.trim());
        const total1 = await ev(() => djLibrary.all().length);
        check('AGREGAR suma los temas de la carpeta', added && total1 > total0, { total0, total1, msg });
        const rbNew = await ev(() => djLibrary.all().filter(t => t.fromRekordbox).length);
        // (la primera vez el aviso dice cuántos recibieron los datos; si la carpeta ya se había agregado, los temas vuelven con lo suyo)
        check('los temas nuevos traen lo de rekordbox (grilla, tono, cues)', rbNew > rbBefore, { rbBefore, rbNew });
        const sample = await ev(() => djLibrary.all().find(t => t.fromRekordbox && t.bpm && t.camelot));
        check('un tema nuevo tiene BPM y tonalidad sin analizar', !!sample, sample && { t: sample.title, bpm: sample.bpm, cam: sample.camelot });
        const st = await ev(async () => (await fetch('api/rekordbox/status')).json());
        check('el estado de rekordbox cuenta los nuevos', st.inLibrary > rb.inLibrary, { antes: rb.inLibrary, ahora: st.inLibrary });
        check('la carpeta agregada se puede sacar (×)', await waitFor(p => [...document.querySelectorAll('[data-rmdir]')].some(b => b.dataset.rmdir.toLowerCase() === p.toLowerCase()), 5000, root.path));
        await ev(p => [...document.querySelectorAll('[data-rmdir]')].find(b => b.dataset.rmdir.toLowerCase() === p.toLowerCase()).click(), root.path);
        check('sacar la carpeta deja la biblioteca como estaba', await waitFor(n => /Carpeta sacada/.test(document.getElementById('lib-statusbar').textContent) && djLibrary.all().length === n, 120000, total0),
            await ev(() => djLibrary.all().length));
    } else console.log('(no hay carpetas de rekordbox para agregar: no se prueba)');

    // ---------------- exportar: el XML sale con los datos
    const xml = await ev(async () => (await fetch('api/rekordbox/export')).text());
    const nTracks = (xml.match(/<TRACK TrackID=/g) || []).length;
    check('exportar XML trae la colección', nTracks >= total0, nTracks);
    check('el XML exportado lleva datos de rekordbox si los había', !withMeta || /Genre=|Album=|Label=/.test(xml));

    check('sin errores en la página', errors.length === 0, errors.slice(0, 5));
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
    process.exitCode = fails ? 1 : 0;
})().catch(e => { console.error('FALLA', e); process.exit(1); });
