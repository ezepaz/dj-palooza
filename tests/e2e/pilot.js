// Piloto automático en Chrome real: mezcla con frase, sincronía, intercambio de graves,
// EXTENDER sin cortes, MEZCLAR YA, SALTAR, control manual y estilo ECO.
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const only = process.argv[2] || 'all';

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 },
        userDataDir: path.join(__dirname, 'profile-pilot'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    const START = parseInt(process.argv[3] || '4');
    await page.evaluateOnNewDocument(s => localStorage.setItem('dj_palooza_active_track', String(s)), START);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 20000, arg) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(100); }
        return false;
    };
    // Controles: cada medida tiene un límite; si alguno falla, el proceso termina con error
    const check = (cond, label, extra) => { console.log(`${cond ? 'OK ' : 'FALLA'} ${label}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`); if (!cond) process.exitCode = 1; };
    await waitFor(() => window.djApp && djApp.getSetlist().length > 0 && window.djLibrary && djLibrary.all().length > 0
        && document.getElementById('local-player-a').readyState >= 1 && document.getElementById('local-player-b').readyState >= 1);
    // Estado limpio
    await ev(() => {
        localStorage.removeItem('dj_palooza_pilot');
        Object.assign(djPilot.prefs, { enabled: true, style: 'auto', bars: 4, maxSync: 6, bassSwap: true, tempoReturn: true, continueSet: true, extendBars: 4 });
        document.body.classList.remove('mixer-open');
    });
    // PLAY con un click real (gesto del usuario)
    await page.click('#btn-play-pause');
    await waitFor(() => djEngine.ready && djEngine.looperReady && djDecks.isPlaying('A'));
    console.log('play:', await ev(() => ({ looper: djEngine.looperReady, A: djDecks.isPlaying('A'), xf: djEngine.state.crossfader, sr: djEngine.sampleRate })));

    // Registro en la página cada 40 ms
    await ev(() => {
        window.__log = [];
        window.__logT = setInterval(() => {
            const tr = djPilot.transition();
            const st = djApp.state();
            const row = { t: performance.now(), xf: djEngine.state.crossfader, phase: tr ? tr.phase : null, style: tr ? tr.style : null, active: st.activeDeck, idx: st.activeTrackIndex };
            ['A', 'B'].forEach(id => {
                row[id] = { play: djDecks.isPlaying(id), pos: djDecks.pos(id), beats: djDecks.hasTrack(id) ? djDecks.barInfo(id).beats : null, bpm: djDecks.hasTrack(id) ? djDecks.effectiveBpm(id) : null, killLow: djEngine.deck(id).state.killLow, rate: djEngine.deck(id).getRate(), sync: djDecks.D[id].sync, loop: !!djDecks.D[id].loop, wl: !!djDecks.D[id].wl };
            });
            if (tr) row.tr = { t0: tr.t0, I: tr.I, O: tr.O, entryPos: tr.entryPos, bars: tr.bars, swapped: tr.swapped, manual: tr.manual };
            window.__log.push(row);
        }, 40);
    });
    const takeLog = () => ev(() => { const l = window.__log; window.__log = []; return l; });

    function analyzeMix(log, label) {
        const rows = log.filter(r => r.tr);
        if (!rows.length) { console.log(label, 'SIN MEZCLA'); return null; }
        const tr = rows[0].tr;
        const O = tr.O, I = tr.I;
        // Precisión de la entrada: en t0 el entrante debe estar en entryPos
        const near = rows.filter(r => r[I].play && Math.abs(r.t - tr.t0) < 400);
        let entryErr = null;
        if (near.length) {
            const errs = near.map(r => r[I].pos - (tr.entryPos + (r.t - tr.t0) / 1000 * r[I].rate)).sort((a, b) => a - b);
            entryErr = errs[Math.floor(errs.length / 2)];
        }
        // Fase entre decks durante la mezcla (ms)
        const mixRows = rows.filter(r => r.phase === 'mix' && r[I].play && r[O].play);
        const ph = mixRows.map(r => {
            let d = (r[O].beats - r[I].beats); d = d - Math.round(d);
            return d * 60000 / r[O].bpm;
        });
        const abs = ph.map(Math.abs).sort((a, b) => a - b);
        const tempoDiff = mixRows.map(r => Math.abs(r[O].bpm - r[I].bpm));
        const xfs = rows.map(r => r.xf);
        const swapRow = rows.find(r => r.tr.swapped);
        const res = {
            style: rows[0].style, O, I, bars: tr.bars,
            entryErrMs: entryErr === null ? null : +(entryErr * 1000).toFixed(1),
            phaseMs: abs.length ? { p50: +abs[Math.floor(abs.length / 2)].toFixed(1), p95: +abs[Math.floor(abs.length * 0.95)].toFixed(1), max: +abs[abs.length - 1].toFixed(1), n: abs.length } : null,
            tempoDiffMax: tempoDiff.length ? +Math.max(...tempoDiff).toFixed(3) : null,
            xfFrom: +xfs[0].toFixed(2), xfTo: +xfs[xfs.length - 1].toFixed(2),
            bassSwapAtK: swapRow ? +((swapRow.t - tr.t0) / (tr.bars * 4 * 60000 / rows[0][O].bpm)).toFixed(2) : null,
            killDuring: { inLowStart: rows.find(r => r.phase === 'preroll') ? rows.find(r => r.phase === 'preroll')[I].killLow : null }
        };
        console.log(label, JSON.stringify(res));
        return res;
    }

    // ---------------------------------------------------------------- 1) mezcla automática por frase
    if (only === 'all' || only === 'mix') {
        const plan = await ev(() => { const p = djPilot.plan(); return p && { style: p.style, bars: p.bars, mixStartBar: p.mixStartBar, exitBar: p.exitBar, mixStartPos: p.mixStartPos, entryPos: p.entryPos, I: p.I, title: p.tI && p.tI.title }; });
        console.log('plan:', JSON.stringify(plan));
        // Ir a 9 s antes del punto de mezcla
        await ev(p => djDecks.seek('A', p.mixStartPos - 9), plan);
        const started = await waitFor(() => !!djPilot.transition(), 15000);
        console.log('transición empezó:', started, await ev(() => { const t = djPilot.transition(); return t && { style: t.style, bars: t.bars, phase: t.phase, inT0: ((t.t0 - performance.now()) / 1000).toFixed(2) }; }));
        const done = await waitFor(() => !djPilot.transition() && djApp.state().activeDeck === 'B', 40000);
        await sleep(600);
        const log = await takeLog();
        const m1 = analyzeMix(log, 'MEZCLA 1:');
        check(started && done, 'mezcla automática: empezó sola y terminó');
        check(m1 && Math.abs(m1.entryErrMs) < 30, 'entrada a tiempo (ms)', m1 && m1.entryErrMs);
        check(m1 && m1.phaseMs && m1.phaseMs.p50 < 4 && m1.phaseMs.p95 < 15, 'en fase durante la mezcla', m1 && m1.phaseMs);
        check(m1 && m1.xfFrom <= 0.05 && m1.xfTo >= 0.95, 'el crossfader cruzó de A a B', m1 && [m1.xfFrom, m1.xfTo]);
        check(m1 && m1.bassSwapAtK >= 0.4 && m1.bassSwapAtK <= 0.6, 'intercambio de graves a mitad de la mezcla', m1 && m1.bassSwapAtK);
        const after1 = await ev(() => ({ A: djDecks.isPlaying('A'), B: djDecks.isPlaying('B'), kills: [djEngine.deck('A').state.killLow, djEngine.deck('B').state.killLow], sync: [djDecks.D.A.sync, djDecks.D.B.sync] }));
        check(!after1.A && after1.B && !after1.kills[0] && !after1.kills[1] && !after1.sync[0] && !after1.sync[1], 'después: A parado, B al aire, sin kills ni SYNC pegados', after1);
        console.log('después:', done, JSON.stringify(await ev(() => ({
            state: djApp.state(), A: djDecks.isPlaying('A'), B: djDecks.isPlaying('B'), xf: djEngine.state.crossfader,
            kills: [djEngine.deck('A').state.killLow, djEngine.deck('B').state.killLow], sync: [djDecks.D.A.sync, djDecks.D.B.sync],
            status: document.getElementById('pl-line1').textContent
        }))));
        // El deck A recibe el tema siguiente
        const prepared = await waitFor(() => { const t = djApp.deckTrack('A'); return t && djApp.getSetlist().indexOf(t) === djApp.state().activeTrackIndex + 1 && document.getElementById('local-player-a').readyState >= 1; }, 10000);
        console.log('próximo cargado en A:', prepared, await ev(() => djApp.deckTrack('A').title));
        check(prepared, 'el tema siguiente quedó cargado en A');
    }

    // ---------------------------------------------------------------- 2) EXTENDER sin cortes
    if (only === 'all' || only === 'ext') {
        const id = await ev(() => djApp.state().activeDeck);
        await ev(() => djPilot.toggleExtender());
        const loopInfo = await ev(id => ({ loop: djDecks.D[id].loop, pos: djDecks.pos(id) }), id);
        console.log('EXTENDER:', JSON.stringify(loopInfo));
        // Esperar dos vueltas completas
        const L = loopInfo.loop;
        const lenS = L.end - L.start;
        const rate = await ev(id => djEngine.deck(id).getRate(), id);
        await takeLog();
        // La biblioteca se recarga sola mientras se analizan temas: no tiene que cortar el loop
        await ev(() => setTimeout(() => window.djLibrary && djLibrary.reload(), 2500));
        await sleep(((L.end - loopInfo.pos) / rate + (lenS / rate) * 1.25 + 1) * 1000);
        const log = await takeLog();
        const pos = log.map(r => r[id].pos);
        let wraps = 0;
        const wrapIdx = [];
        for (let i = 1; i < pos.length; i++) { if (pos[i] - pos[i - 1] < -1) { wraps++; wrapIdx.push(i); } }
        // Fase: la posición dentro del loop tiene que avanzar como un reloj
        const t0 = log[0].t, p0 = pos[0];
        const errs = log.map((r, i) => { const v = p0 + (r.t - t0) / 1000 * rate; let e = pos[i] - (L.start + (((v - L.start) % lenS) + lenS) % lenS); if (e > lenS / 2) e -= lenS; if (e < -lenS / 2) e += lenS; return e * 1000 / rate; });
        // Cambio de fase en cada vuelta: después de la vuelta contra la mediana de antes
        const med = a => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
        const around = k => { const i = wrapIdx[k]; if (i === undefined || i < 6) return null; const base = med(errs.slice(Math.max(0, i - 25), i - 1)); const w = errs.slice(i + 1, i + 12).map(e => Math.abs(e - base)); return +Math.max(...w).toFixed(1); };
        const seamlessAt = wrapIdx.map(i => log.slice(Math.max(0, i - 3), i + 3).some(r => r[id].wl));
        const wl = log.filter(r => r[id].wl).length;
        console.log('vueltas:', wraps, 'sin cortes en cada vuelta:', JSON.stringify(seamlessAt), 'muestras con looper:', wl, '/', log.length, 'error de fase tras cada vuelta (ms):', JSON.stringify(wrapIdx.map((_, k) => around(k))), 'dentro del loop:', pos.every(p => p >= L.start - 0.1 && p <= L.end + 0.05));
        await ev(() => djPilot.toggleExtender()); // soltar: termina la frase
        await sleep((lenS + 0.8) * 1000);
        const after = await ev(id => ({ loop: !!djDecks.D[id].loop, pos: djDecks.pos(id), ext: djPilot.extending() }), id);
        console.log('soltado:', JSON.stringify(after), 'pasó el final del loop:', after.pos > L.end);
        check(wraps >= 2 && seamlessAt[seamlessAt.length - 1] && pos.every(p => p >= L.start - 0.1 && p <= L.end + 0.05), 'EXTENDER: repite la frase sin cortes desde la segunda vuelta', { wraps, seamlessAt });
        check(!after.loop && !after.ext && after.pos > L.end, 'EXTENDER soltado: termina la frase y sigue el tema');
        await takeLog();
    }

    // ---------------------------------------------------------------- 3) SALTAR
    if (only === 'all' || only === 'skip') {
        const before = await ev(() => { const sl = djApp.getSetlist(); const i = djApp.state().activeTrackIndex; return { next: sl[i + 1].title, last: sl[sl.length - 1].title, len: sl.length }; });
        await ev(() => djPilot.skipNext());
        await sleep(2500);
        const after = await ev(() => { const sl = djApp.getSetlist(); const st = djApp.state(); const idle = st.activeDeck === 'A' ? 'B' : 'A'; return { next: sl[st.activeTrackIndex + 1].title, last: sl[sl.length - 1].title, idle: (djApp.deckTrack(idle) || {}).title, len: sl.length }; });
        console.log('SALTAR:', JSON.stringify({ before, after, ok: after.last === before.next && after.idle === after.next }));
        check(after.last === before.next && after.idle === after.next, 'SALTAR: el próximo pasa al final y se carga el siguiente');
    }

    // ---------------------------------------------------------------- 4) MEZCLAR YA + control manual
    if (only === 'all' || only === 'now') {
        await takeLog();
        await ev(() => djPilot.mixNow());
        const t = await ev(() => { const tr = djPilot.transition(); if (!tr) return null; const O = tr.O; const beatsAtT0 = djDecks.barInfo(O).beats + (tr.t0 - performance.now()) / 60000 * djDecks.effectiveBpm(O); return { style: tr.style, bars: tr.bars, inS: (tr.t0 - performance.now()) / 1000, beatsAtT0, mod16: ((beatsAtT0 % 16) + 16) % 16 }; });
        console.log('MEZCLAR YA:', JSON.stringify(t));
        check(t && t.inS >= 1.2 && (t.mod16 < 0.08 || t.mod16 > 15.92), 'MEZCLAR YA: en el próximo bloque de 16 beats', t && { inS: t.inS, mod16: t.mod16 });
        // En plena mezcla, el usuario mueve el crossfader
        await waitFor(() => djPilot.transition() && djPilot.transition().phase === 'mix', 20000);
        await sleep(1200);
        await ev(() => djApp.setCrossfader(0.5));
        await sleep(300);
        const manual = await ev(() => ({ manual: djPilot.transition() && djPilot.transition().manual, line: document.getElementById('pl-line1').textContent }));
        console.log('control manual:', JSON.stringify(manual));
        check(manual.manual === true, 'mover el crossfader en plena mezcla pasa a control manual');
        // Termina el usuario llevando el crossfader al otro lado
        const I = await ev(() => djPilot.transition().I);
        await ev(I => djApp.setCrossfader(I === 'A' ? 0 : 1), I);
        const fin = await waitFor(() => !djPilot.transition(), 8000);
        await sleep(400);
        console.log('terminó la mezcla manual:', fin, JSON.stringify(await ev(() => ({ st: djApp.state(), A: djDecks.isPlaying('A'), B: djDecks.isPlaying('B') }))));
        const m2 = analyzeMix(await takeLog(), 'MEZCLA 2 (YA):');
        check(fin, 'la mezcla manual termina con el crossfader del otro lado');
        check(m2 && Math.abs(m2.entryErrMs) < 30 && m2.phaseMs && m2.phaseMs.p50 < 4, 'MEZCLAR YA: entrada a tiempo y en fase', m2 && { entry: m2.entryErrMs, phase: m2.phaseMs });
    }

    // ---------------------------------------------------------------- 5) estilo ECO
    if (only === 'all' || only === 'eco') {
        await sleep(3000); // que se cargue el próximo
        await ev(() => { djPilot.prefs.style = 'eco'; });
        await takeLog();
        await ev(() => djPilot.mixNow());
        const t = await ev(() => { const tr = djPilot.transition(); return tr && { style: tr.style, inS: ((tr.t0 - performance.now()) / 1000).toFixed(2) }; });
        console.log('ECO:', JSON.stringify(t));
        const fin = await waitFor(() => !djPilot.transition(), 15000);
        await sleep(1500);
        const log = await takeLog();
        const st = await ev(() => ({ st: djApp.state(), A: djDecks.isPlaying('A'), B: djDecks.isPlaying('B'), echo: [djEngine.deck('A').state.echo, djEngine.deck('B').state.echo], xf: djEngine.state.crossfader }));
        console.log('ECO terminó:', fin, JSON.stringify(st));
        const res = analyzeMix(log, 'MEZCLA 3 (ECO):');
        check(t && t.style === 'eco' && fin, 'ECO: mezcla con eco y termina');
        check(!st.echo[0] && !st.echo[1], 'ECO: el eco se apaga al terminar');
        check(res && Math.abs(res.entryErrMs) < 30, 'ECO: el que entra cae en el compás (ms)', res && res.entryErrMs);
        await ev(() => { djPilot.prefs.style = 'auto'; });
    }

    await page.screenshot({ path: path.join(__dirname, 'pilot-end.png') });
    console.log('errores:', errors);
    check(errors.length === 0, 'sin errores en la página');
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
