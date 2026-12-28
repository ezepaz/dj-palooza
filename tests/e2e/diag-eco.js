// Diagnóstico de la entrada sin SYNC (estilo ECO): error de posición del entrante en el preroll
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const START = parseInt(process.argv[2] || '6');
const STYLE = process.argv[3] || 'eco';
(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-diag'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(s => { localStorage.setItem('dj_palooza_active_track', String(s)); localStorage.removeItem('dj_palooza_pilot'); }, START);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn)) return true; await sleep(100); } return false; };
    await waitFor(() => window.djApp && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length && document.getElementById('local-player-a').readyState >= 1 && document.getElementById('local-player-b').readyState >= 1);
    await ev(st => { Object.assign(djPilot.prefs, { enabled: false, style: st, bars: 4 }); document.body.classList.remove('mixer-open'); }, STYLE);
    await page.click('#btn-play-pause');
    await waitFor(() => djEngine.ready && djEngine.looperReady && djDecks.isPlaying('A'));
    console.log('lat', await ev(() => [localStorage.getItem('dj_palooza_start_latency'), localStorage.getItem('dj_palooza_seek_lag')]));
    await ev(() => {
        window.__log = [];
        setInterval(() => {
            const tr = djPilot.transition();
            if (!tr) return;
            const I = tr.I, el = djDecks.D[I].el, rate = djEngine.deck(I).getRate();
            const now = performance.now();
            window.__log.push({ ph: tr.phase, toT0: +((tr.t0 - now) / 1000).toFixed(3), err: +((djDecks.pos(I) - (tr.entryPos - (tr.t0 - now) / 1000 * rate)) * 1000).toFixed(1), pr: +el.playbackRate.toFixed(4), rate: +rate.toFixed(4), play: !el.paused, seeking: el.seeking, seeks: tr.seeks, nudging: !!tr.nudging });
        }, 20);
    });
    for (let k = 0; k < 2; k++) {
        await sleep(2500);
        const p = await ev(() => { const p = djPilot.plan(); return p && { style: p.style, I: p.I, t: p.tI && p.tI.title, entry: p.entryPos }; });
        console.log(`--- mezcla ${k + 1}:`, JSON.stringify(p));
        await ev(() => djPilot.mixNow());
        await waitFor(() => !djPilot.transition(), 30000);
        const log = await ev(() => { const l = window.__log; window.__log = []; return l; });
        log.filter((r, i) => i % 4 === 0 && r.toT0 > -0.6).forEach(r => console.log(r.ph.padEnd(8), String(r.toT0).padStart(7), 'err', String(r.err).padStart(8), 'pr', r.pr, 'rate', r.rate, r.play ? '' : 'PAUSA', r.seeking ? 'SEEK' : '', 'seeks', r.seeks, r.nudging ? 'nudge' : ''));
        await sleep(2000);
    }
    console.log('lat', await ev(() => [localStorage.getItem('dj_palooza_start_latency'), localStorage.getItem('dj_palooza_seek_lag')]));
    console.log('errores:', errors);
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
