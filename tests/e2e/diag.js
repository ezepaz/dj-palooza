// Diagnóstico de fase: dos mezclas seguidas (la segunda con el maestro volviendo a su tempo)
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const START = parseInt(process.argv[2] || '1');
let fails = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); if (!ok) fails++; };

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 },
        userDataDir: path.join(__dirname, 'profile-diag'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(s => { localStorage.setItem('dj_palooza_active_track', String(s)); localStorage.removeItem('dj_palooza_pilot'); }, START);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn)) return true; await sleep(100); } return false; };
    await waitFor(() => window.djApp && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length && document.getElementById('local-player-a').readyState >= 1 && document.getElementById('local-player-b').readyState >= 1);
    await ev(() => { Object.assign(djPilot.prefs, { enabled: false, style: 'auto', bars: 4, tempoReturn: true }); document.body.classList.remove('mixer-open'); });
    await page.click('#btn-play-pause');
    await waitFor(() => djEngine.ready && djEngine.looperReady && djDecks.isPlaying('A'));
    await ev(() => {
        window.__log = [];
        setInterval(() => {
            const tr = djPilot.transition();
            const r = { t: performance.now(), ph: tr ? tr.phase : '-', st: tr ? tr.style : '' };
            if (tr) {
                const O = tr.O, I = tr.I;
                const bo = djDecks.barInfo(O).beats, bi = djDecks.barInfo(I).beats;
                let d = bo - bi; d -= Math.round(d);
                r.errMs = +(d * 60000 / djDecks.effectiveBpm(O)).toFixed(1);
                r.gI = djEngine.crossfaderGains()[I === 'A' ? 0 : 1] * djEngine.deck(I).state.fader;
                r.toT0 = +((tr.t0 - r.t) / 1000).toFixed(2);
                r.I = { play: djDecks.isPlaying(I), sync: djDecks.D[I].sync, pr: +document.getElementById(I === 'A' ? 'local-player-a' : 'local-player-b').playbackRate.toFixed(4), base: +djEngine.deck(I).getRate().toFixed(4), seeking: djDecks.D[I].el.seeking, nudge: djDecks.D[I].nudge, wl: !!djDecks.D[I].wl, glide: !!djDecks.D[I].glide, ema: djDecks.D[I].errEma };
                r.O = { pr: +djDecks.D[O].el.playbackRate.toFixed(4), base: +djEngine.deck(O).getRate().toFixed(4), glide: !!djDecks.D[O].glide };
                r.cold = tr.coldErr; r.lat = localStorage.getItem('dj_palooza_start_latency'); r.posI = +djDecks.pos(I).toFixed(4); r.ct = +djDecks.D[I].el.currentTime.toFixed(4);
            }
            window.__log.push(r);
        }, 40);
    });
    if (process.argv[5] === 'bg') {
        const other = await browser.newPage();
        await other.goto('about:blank');
        await other.bringToFront();
        await sleep(500);
        console.log('página de fondo:', await ev(() => document.visibilityState));
        await ev(() => { window.__ticks = 0; const f = () => { window.__ticks++; requestAnimationFrame(f); }; requestAnimationFrame(f); window.__iv = 0; setInterval(() => window.__iv++, 16); });
        await sleep(2000);
        console.log('en 2 s: cuadros de pantalla', await ev(() => window.__ticks), 'temporizador de 16 ms', await ev(() => window.__iv));
    }
    for (let k = 0; k < 2; k++) {
        await sleep(2500);
        const p = await ev(() => { const p = djPilot.plan(); return p && { style: p.style, I: p.I, t: p.tI && p.tI.title }; });
        console.log(`--- mezcla ${k + 1}:`, JSON.stringify(p));
        if (process.argv[4] === 'same') {
            // Mismo tempo: el maestro se lleva al tempo original del entrante (el entrante queda a velocidad 1)
            const r = await ev(() => { const p = djPilot.plan(); const O = p.I === 'A' ? 'B' : 'A', I = p.I; const nI = djDecks.effectiveBpm(I) / djEngine.deck(I).getRate(); const nO = djDecks.effectiveBpm(O) / djEngine.deck(O).getRate(); djDecks.cancelGlide(O); djEngine.deck(O).setRate(nI / nO); return { O, rateO: djEngine.deck(O).getRate(), bpmO: djDecks.effectiveBpm(O), bpmI: nI }; });
            console.log('mismo tempo:', JSON.stringify(r));
            await sleep(1500);
        }
        await ev(() => djPilot.mixNow());
        const began = await waitFor(() => !!djPilot.transition(), 8000);
        const ended = await waitFor(() => !djPilot.transition(), 30000);
        check(`mezcla ${k + 1}: empieza y termina`, began && ended);
        const log = await ev(() => { const l = window.__log.filter(r => r.ph !== '-'); window.__log = []; return l; });
        // Resumen cada ~0.4 s
        const iStart = log.findIndex((r, i) => i > 0 && r.I && r.I.play && log[i - 1].I && !log[i - 1].I.play);
        if (iStart > 0) { console.log('arranque en frío: lat', log[iStart].lat, 'coldErr', log.map(r => r.cold).filter(v => v !== undefined).pop());
            log.slice(iStart - 1, iStart + 30).forEach(r => console.log('  ', r.ph.padEnd(8), String(r.toT0).padStart(6), 'err', String(r.errMs).padStart(7), 'pos', r.posI, 'ct', r.ct, 'pr', r.I.pr, 'sync', r.I.sync, 'ema', r.I.ema && r.I.ema.toFixed(4))); }
        if (process.argv[3] !== 'cold') log.filter((r, i) => i % 10 === 0).forEach(r => console.log(r.ph.padEnd(8), String(r.toT0).padStart(6), 'err', String(r.errMs).padStart(7), JSON.stringify(r.I), JSON.stringify(r.O)));
        const mix = log.filter(r => r.ph === 'mix').map(r => Math.abs(r.errMs)).sort((a, b) => a - b);
        if (mix.length) console.log('fase en mezcla (ms): p50', mix[Math.floor(mix.length / 2)], 'p95', mix[Math.floor(mix.length * 0.95)], 'max', mix[mix.length - 1]);
        const aud = log.filter(r => r.ph === 'mix' && r.gI >= 0.25).map(r => Math.abs(r.errMs)).sort((a, b) => a - b);
        const firstAud = log.find(r => r.ph === 'mix' && r.gI >= 0.25);
        if (aud.length) console.log('fase con el entrante audible (ganancia ≥ 0,25, desde', firstAud.toT0, 's): p50', aud[Math.floor(aud.length / 2)], 'p95', aud[Math.floor(aud.length * 0.95)], 'max', aud[aud.length - 1]);
        const q = (a, f) => a[Math.min(a.length - 1, Math.floor(a.length * f))];
        check(`mezcla ${k + 1}: en fase mientras se escucha el que entra (p50 < 5 ms, p95 < 20 ms)`,
            aud.length > 5 && q(aud, 0.5) < 5 && q(aud, 0.95) < 20, aud.length ? { p50: q(aud, 0.5), p95: q(aud, 0.95), n: aud.length } : 'sin muestras');
        await sleep(3000);
    }
    console.log('errores:', errors);
    check('sin errores en la página', errors.length === 0, errors.slice(0, 3));
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
    process.exitCode = fails ? 1 : 0;
})().catch(e => { console.error('FALLO', e); process.exit(1); });
