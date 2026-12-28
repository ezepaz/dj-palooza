// El piloto aprende una mezcla hecha "a mano" con el WeGO3 (simulado por MIDI) y la repite.
// 1) Mezcla a mano A→B: B arranca en el 1 del compás M (16 antes de la salida de A), SYNC,
//    crossfader de A a B en 8 compases, graves: B sin graves hasta el compás 5, ahí A sin graves y B con;
//    un PHASER en B del beat 8 al 12.
// 2) Se guarda la mezcla (servidor) con lo esperado.
// 3) El piloto (ESTILO Como vos) la repite en el pase siguiente: misma forma, en fase, a tiempo.
// 4) Tomar el control en medio de una mezcla tuya, olvidarla desde la lista.
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const START = parseInt(process.argv[2] || '4');

(async () => {
    const prof = path.join(__dirname, 'profile-learn');
    fs.rmSync(prof, { recursive: true, force: true });
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 },
        userDataDir: prof,
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(s => {
        localStorage.setItem('dj_palooza_active_track', String(s));
        localStorage.setItem('dj_palooza_pilot', JSON.stringify({ enabled: false, style: 'auto', bars: 'auto', maxSync: 6, bassSwap: true, tempoReturn: true, continueSet: true, extendBars: 16 }));
    }, START);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 20000, arg) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(100); }
        return false;
    };
    const ok = (cond, label, extra) => { console.log(`${cond ? 'OK ' : 'FALLA'} ${label}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`); if (!cond) process.exitCode = 1; };

    await waitFor(() => window.djApp && djApp.getSetlist().length > 0 && window.djLibrary && djLibrary.all().length > 0 && window.djLearn
        && document.getElementById('local-player-a').readyState >= 1 && document.getElementById('local-player-b').readyState >= 1);
    ok(await ev(() => !!document.getElementById('pl-learn') && !!document.getElementById('pl-mixes')), 'controles APRENDER y MIS MEZCLAS en el panel del piloto');
    ok(await ev(() => !!document.querySelector('#pl-style option[value="learned"]')), 'ESTILO tiene "Como vos"');
    await ev(() => document.body.classList.remove('mixer-open'));
    await page.click('#btn-play-pause');
    await waitFor(() => djEngine.ready && djEngine.looperReady && djDecks.isPlaying('A'));
    await sleep(1200);

    // ------------------------------------------------------------------ 1) mezcla a mano
    const info = await ev(() => {
        const p = djPilot.plan();
        const g = djDecks.deckGrid('A');
        return { exitBar: p.exitBar, entryBarB: parseInt(djApp.deckTrack('B').entryBar) || 1, bar: g.bar, titleA: djApp.deckTrack('A').title, titleB: djApp.deckTrack('B').title, bpmA: djDecks.effectiveBpm('A'), bpmB: djDecks.deckGrid('B').bpm };
    });
    const M = info.exitBar - 16;
    console.log('mezcla a mano:', JSON.stringify(info), 'arranca en el compás', M);
    await ev((M) => djDecks.seek('A', djDecks.barTimeFor(djDecks.D.A.track, M, 'A') - 6), M);
    await sleep(600);
    // El "DJ": todo por MIDI como el WeGO3 (canal 7 mixer, canales 1/2 decks)
    await ev((M) => {
        const send = b => djController.simulate(b);
        const cc14 = (msb, v) => { const n = Math.round(Math.max(0, Math.min(1, v)) * 16383); send([0xB6, msb, n >> 7]); send([0xB6, msb + 0x20, n & 127]); };
        window.__dj = { log: [] };
        cc14(0x1F, 0);       // crossfader del lado de A
        cc14(0x10, 0);       // B sin graves
        cc14(0x15, 1);       // fader B arriba
        const startBeat = (M - 1) * 4;
        let played = false, synced = false, swapped = false, stopped = false, lastXf = -1, fxOn = false, fxOff = false;
        window.__djT = setInterval(() => {
            const b = djDecks.beatPos('A') - startBeat;
            if (!played && b >= -0.03) { send([0x91, 0x0B, 0x7F]); send([0x91, 0x0B, 0x00]); played = true; __dj.playAt = b; }
            if (played && !synced && b >= 0.6) { send([0x91, 0x58, 0x7F]); send([0x91, 0x58, 0x00]); synced = true; }
            if (played && b >= 0) {
                const x = Math.max(0, Math.min(1, b / 32));
                if (Math.abs(x - lastXf) > 0.004 || (x === 1 && lastXf !== 1)) { cc14(0x1F, x); lastXf = x; }
            }
            if (played && !fxOn && b >= 8) { djDecks.setFx('B', { type: 'phaser', beats: 4, depth: 0.5, on: true }); fxOn = true; }
            if (fxOn && !fxOff && b >= 12) { djDecks.setFx('B', { on: false }); fxOff = true; }
            if (!swapped && b >= 16) { cc14(0x10, 0.5); cc14(0x0F, 0); swapped = true; __dj.swapAt = b; }
            if (!stopped && b >= 34) { send([0x90, 0x0B, 0x7F]); send([0x90, 0x0B, 0x00]); stopped = true; __dj.stopAt = b; }
        }, 15);
    }, M);
    // Aprendiendo: la línea del piloto lo dice
    const sawRec = await waitFor(() => /APRENDIENDO/.test(document.getElementById('pl-line1').textContent), 20000);
    ok(sawRec, 'la línea del piloto muestra "APRENDIENDO TU MEZCLA" mientras mezclás');
    const recNow = await ev(() => { const r = djLearn._rec(); return r && { phase: r.phase, outBar0: r.outBar0, inBeat0: r.inBeat0 }; });
    console.log('grabando:', JSON.stringify(recNow));
    const learned = await waitFor(() => djLearn.list().length === 1, 60000);
    ok(learned, 'la mezcla quedó aprendida');
    await ev(() => clearInterval(window.__djT));
    const human = await ev(() => window.__dj);
    const tpl = await ev(() => djLearn.list()[0]);
    console.log('humano:', JSON.stringify({ playAt: human.playAt, swapAt: human.swapAt, stopAt: human.stopAt }));
    console.log('aprendida:', JSON.stringify({ bars: tpl.bars, tailBeats: tpl.tailBeats, synced: tpl.synced, out: tpl.out, inn: tpl.inn, start: tpl.start, summary: tpl.summary, ctx: tpl.ctx, nLanes: Object.fromEntries(Object.entries(tpl.lanes).map(([k, v]) => [k, v.length])), events: tpl.events }));
    ok(Math.abs(tpl.bars - 7.9) < 0.15, 'largo ≈ 7,9 compases (hasta que A deja de escucharse)', tpl.bars);
    ok(tpl.out.barsToExit === 16, 'empezó 16 compases antes de la salida de A', tpl.out.barsToExit);
    ok(tpl.inn.anchor === 'entry' && tpl.inn.bars === 0, 'B entró desde su compás de entrada', tpl.inn);
    ok(Math.abs(tpl.inn.phase) < 0.1, 'B en fase con A (beats)', tpl.inn.phase);
    ok(tpl.synced === true, 'sincronizada');
    ok(Math.abs(tpl.summary.swapBeat - 16) <= 0.3, 'cambio de graves en el beat 16 (compás 5)', tpl.summary.swapBeat);
    ok(/crossfader/.test(tpl.summary.text) && /graves en el compás 5/.test(tpl.summary.text), 'resumen', tpl.summary.text);
    const fxEv = tpl.events.filter(e => e[1] === 'IN.fx'), iFx = fxEv.findIndex(e => e[2] && e[2].on);
    const fxOnEv = fxEv[iFx], fxOffEv = iFx >= 0 ? fxEv.slice(iFx + 1).find(e => e[2] && !e[2].on) : null;
    ok(fxOnEv && fxOffEv && fxOnEv[2].type === 'phaser' && fxOnEv[2].beats === 4 && Math.abs(fxOnEv[0] - 8) < 0.3 && Math.abs(fxOffEv[0] - 12) < 0.3,
        'efecto aprendido: PHASER del que entra del beat 8 al 12', fxEv);
    ok(/efectos/.test(tpl.summary.text), 'el resumen dice "efectos"', tpl.summary.text);
    const lx = tpl.lanes.xf, vAt = (L, b) => ev((L, b) => djLearn.valueAt(L, b), L, b);
    const xs = []; for (const b of [0, 8, 16, 24, 31]) xs.push(+(await vAt(lx, b)).toFixed(3));
    ok(xs.every((x, i) => Math.abs(x - [0, 8, 16, 24, 31][i] / 32) < 0.03), 'crossfader aprendido: rampa de 0 a 1 en 32 beats', xs);
    console.log('xf:', JSON.stringify(lx));
    ok(lx.length <= 12, 'carril del crossfader simplificado', lx.length);
    if (process.argv[3] === 'solo-aprender') { await ev(id => fetch('api/mixes/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }), tpl.id); await browser.close(); return; }
    const inLow = [await vAt(tpl.lanes['IN.low'], 15.5), await vAt(tpl.lanes['IN.low'], 16.6)], outLow = [await vAt(tpl.lanes['OUT.low'], 15.5), await vAt(tpl.lanes['OUT.low'], 16.6)];
    ok(inLow[0] < 0.01 && Math.abs(inLow[1] - 0.5) < 0.01 && Math.abs(outLow[0] - 0.5) < 0.02 && outLow[1] < 0.01, 'graves aprendidos (B 0→0,5; A 0,5→0 en el beat 16)', { inLow, outLow });
    const server = await ev(() => fetch('api/mixes').then(r => r.json()));
    ok(server.mixes.length === 1 && server.mixes[0].id === tpl.id, 'guardada en el servidor (library.db)');
    const btnN = await ev(() => document.getElementById('pl-mixes-n').textContent);
    ok(btnN === '1', 'el botón muestra 1 mezcla', btnN);

    // ------------------------------------------------------------------ 2) el piloto la repite
    await waitFor(() => djApp.state().activeDeck === 'B' && djApp.deckTrack('A') && djApp.getSetlist().indexOf(djApp.deckTrack('A')) === djApp.state().activeTrackIndex + 1 && document.getElementById('local-player-a').readyState >= 1, 15000);
    await ev(() => { djPilot.prefs.style = 'learned'; djPilot.setEnabled(true); });
    await sleep(300);
    const plan = await ev(() => { const p = djPilot.plan(); return p && { style: p.style, mixStartBar: p.mixStartBar, exitBar: p.exitBar, entryBar: p.entryBar, entryBarSet: parseInt(p.tI.entryBar) || 1, bars: p.bars, syncMode: p.syncMode, tpl: p.tpl && p.tpl.id, mixStartPos: p.mixStartPos, line: document.getElementById('pl-line1').textContent }; });
    console.log('plan:', JSON.stringify(plan));
    ok(plan && plan.style === 'learned' && plan.tpl === tpl.id, 'el piloto planea COMO VOS con tu mezcla');
    ok(plan.mixStartBar === plan.exitBar - 16 && plan.entryBar === plan.entryBarSet, 'arranca 16 compases antes de la salida, con el nuevo en su compás de entrada');
    ok(/COMO VOS/.test(plan.line), 'línea del piloto: Próxima COMO VOS', plan.line);
    await ev(() => { djPilot.prefs.style = 'auto'; });
    await sleep(150);
    const autoPlan = await ev(() => { const p = djPilot.plan(); const s = p && p.style; djPilot.prefs.style = 'learned'; return { style: s, ctx: djPilot.context(p.O, p.I) }; });
    console.log('con ESTILO Automático elegiría:', JSON.stringify(autoPlan));
    await sleep(120);

    await ev(() => {
        window.__log = [];
        window.__logT = setInterval(() => {
            const tr = djPilot.transition();
            const row = { t: performance.now(), xf: djEngine.state.crossfader, phase: tr ? tr.phase : null, style: tr ? tr.style : null, manual: tr ? tr.manual : null, line: document.getElementById('pl-line1').textContent, focus: djPilot.focus() };
            ['A', 'B'].forEach(id => { const s = djEngine.deck(id).state; row[id] = { play: djDecks.isPlaying(id), pos: djDecks.pos(id), beats: djDecks.hasTrack(id) ? djDecks.barInfo(id).beats : null, bpm: djDecks.effectiveBpm(id), rate: djEngine.deck(id).getRate(), low: s.low, hi: s.hi, fader: s.fader, filter: s.filter, killLow: s.killLow, fx: djDecks.fxState(id).on }; });
            if (tr) row.tr = { t0: tr.t0, I: tr.I, O: tr.O, entryPos: tr.entryPos, bars: tr.bars, beatMs: tr.beatMs, swapBeat: tr.swapBeat };
            window.__log.push(row);
        }, 20);
    });
    await ev(p => djDecks.seek('B', p.mixStartPos - 9), plan);
    const started = await waitFor(() => !!djPilot.transition(), 15000);
    ok(started, 'la transición empezó sola');
    const done = await waitFor(() => !djPilot.transition() && djApp.state().activeDeck === 'A', 45000);
    ok(done, 'terminó y A quedó al aire');
    await sleep(800);
    const log = await ev(() => { clearInterval(window.__logT); return window.__log; });
    const rows = log.filter(r => r.tr);
    const trx = rows[0].tr, O = trx.O, I = trx.I;
    // Entrada en t0
    const near = rows.filter(r => r[I].play && Math.abs(r.t - trx.t0) < 400);
    const errs = near.map(r => r[I].pos - (trx.entryPos + (r.t - trx.t0) / 1000 * r[I].rate)).sort((a, b) => a - b);
    const entryErr = errs.length ? errs[Math.floor(errs.length / 2)] * 1000 : null;
    ok(entryErr !== null && Math.abs(entryErr) < 30, 'entrada en el compás justo (ms; la automática da lo mismo, la fase es lo que manda)', +entryErr.toFixed(1));
    // Fase durante la mezcla
    const mixRows = rows.filter(r => r.phase === 'mix' && r[I].play && r[O].play);
    const ph = mixRows.map(r => { let d = r[O].beats - r[I].beats; d -= Math.round(d); return Math.abs(d * 60000 / r[O].bpm); }).sort((a, b) => a - b);
    ok(ph.length && ph[Math.floor(ph.length / 2)] < 4, 'en fase durante la mezcla (p50 ms)', { p50: +ph[Math.floor(ph.length / 2)].toFixed(1), p95: +ph[Math.floor(ph.length * 0.95)].toFixed(1) });
    // Forma: crossfader y graves contra lo aprendido (en beats desde t0)
    const beatOf = r => (r.t - trx.t0) / trx.beatMs;
    const role = x => (O === 'A' ? x : 1 - x);
    const sample = b => { const r = rows.reduce((best, x) => (Math.abs(beatOf(x) - b) < Math.abs(beatOf(best) - b) ? x : best), rows[0]); return r; };
    const xfErr = [];
    for (const b of [1, 4, 8, 12, 16, 20, 24, 28, 31]) {
        const r = sample(b);
        const want = await vAt(tpl.lanes.xf, beatOf(r));
        xfErr.push(+Math.abs(role(r.xf) - want).toFixed(3));
    }
    ok(Math.max(...xfErr) < 0.02, 'crossfader igual a tu mezcla', xfErr);
    const r15 = sample(15.4), r17 = sample(16.8);
    ok(r15[I].low < 0.01 && Math.abs(r15[O].low - 0.5) < 0.03 && Math.abs(r17[I].low - 0.5) < 0.01 && r17[O].low < 0.03, 'graves: cambian en el beat 16 como vos', { antes: [r15[I].low, r15[O].low], despues: [r17[I].low, r17[O].low] });
    const swapRow = rows.find(r => r.focus === I);
    ok(swapRow && Math.abs(beatOf(swapRow) - tpl.summary.swapBeat) < 0.5, 'la tablatura pasa al tema nuevo cuando toma los graves', swapRow && +beatOf(swapRow).toFixed(2));
    const stopRow = log.find(r => r.t > trx.t0 && !r[O].play);
    ok(stopRow && Math.abs((stopRow.t - trx.t0) / trx.beatMs - tpl.bars * 4) < 0.4, 'el que sale para donde lo dejaste de escuchar vos (beat)', stopRow && +((stopRow.t - trx.t0) / trx.beatMs).toFixed(2));
    ok(rows.some(r => /COMO VOS \d+\/8/.test(r.line)), 'línea: COMO VOS n/8');
    const fxRows = rows.filter(r => r[I].fx);
    const fxSpan = fxRows.length ? [+beatOf(fxRows[0]).toFixed(2), +beatOf(fxRows[fxRows.length - 1]).toFixed(2)] : null;
    ok(fxSpan && Math.abs(fxSpan[0] - 8) < 0.4 && Math.abs(fxSpan[1] - 12) < 0.4, 'el efecto del que entra se prende y se apaga donde lo hiciste vos (beats)', fxSpan);
    const after = await ev(() => ({ A: djEngine.deck('A').state, B: djEngine.deck('B').state, tail: !!djPilot.tail(), auto: djPilot.automating() }));
    ok(Math.abs(after[O].low - 0.5) < 0.001 && after[O].filter === 0 && !after[O].killLow, 'el que salió quedó neutro', { low: after[O].low });
    ok(Math.abs(after[I].low - 0.5) < 0.01 && Math.abs(after[I].hi - 0.5) < 0.01, 'el que entró quedó con los graves', { low: after[I].low });
    ok(await ev(() => djLearn.list().length === 1), 'la mezcla del piloto no se aprende como tuya');

    // ------------------------------------------------------------------ 3) tomar el control en medio de tu mezcla
    await waitFor(() => { const t = djApp.deckTrack('B'); return t && djApp.getSetlist().indexOf(t) === djApp.state().activeTrackIndex + 1 && document.getElementById('local-player-b').readyState >= 1; }, 15000);
    await sleep(500);
    const p2 = await ev(() => { const p = djPilot.plan(); return p && { style: p.style, mixStartPos: p.mixStartPos, O: p.O, I: p.I }; });
    ok(p2 && p2.style === 'learned', 'el pase siguiente también es COMO VOS');
    await ev(p => djDecks.seek(p.O, p.mixStartPos - 6), p2);
    await waitFor(() => djPilot.transition() && djPilot.transition().phase === 'mix' && (performance.now() - djPilot.transition().t0) / djPilot.transition().beatMs > 6, 20000);
    await ev(I => djController.simulate([0xB6, I === 'A' ? 0x0F : 0x10, 100]), p2.I); // perilla LOW del que entra (toma suave: ya la agarra)
    await sleep(200);
    const man = await ev(() => ({ manual: djPilot.transition() && djPilot.transition().manual, line: document.getElementById('pl-line2').textContent }));
    console.log('después de tocar:', JSON.stringify(man));
    // El LOW físico arranca en otra posición: hay que llevarlo hasta el valor actual (toma suave). Si no agarró, se toca el crossfader en pantalla.
    if (!man.manual) await ev(() => djApp.setCrossfader(djEngine.state.crossfader + 0.05));
    await sleep(150);
    ok(await ev(() => djPilot.transition() && djPilot.transition().manual), 'tocar algo de tu mezcla pasa a control manual');
    await ev(I => djApp.setCrossfader(I === 'A' ? 0 : 1), p2.I);
    const fin2 = await waitFor(() => !djPilot.transition(), 8000);
    ok(fin2, 'terminás vos la mezcla con el crossfader y el piloto la cierra');
    await sleep(500);

    // ------------------------------------------------------------------ 4) PROBAR con el piloto apagado
    await ev(() => djPilot.setEnabled(false));
    await waitFor(() => { const t = djApp.deckTrack(djApp.state().activeDeck === 'A' ? 'B' : 'A'); return t && djApp.getSetlist().indexOf(t) === djApp.state().activeTrackIndex + 1; }, 15000);
    await sleep(800);
    const O3 = await ev(() => djApp.state().activeDeck);
    await ev(O => { const p = djPilot.plan(); djDecks.seek(O, p.exitPos - 60); }, O3); // lejos del punto de mezcla de siempre
    await sleep(700);
    await page.click('#pl-mixes');
    await sleep(200);
    const beforeTry = await ev(O => ({ beats: djDecks.barInfo(O).beats, bpm: djDecks.effectiveBpm(O), now: performance.now() }), O3);
    await page.click('.lp-row [data-act="try"]');
    await sleep(100);
    const tried = await ev(() => { const t = djPilot.transition(); return t && { style: t.style, t0: t.t0, beatMs: t.beatMs, O: t.O, text: t.tplText }; });
    ok(tried && tried.style === 'learned' && tried.O === O3, 'PROBAR arranca tu mezcla ya (con el piloto apagado)', tried);
    if (tried) {
        const atBeat = beforeTry.beats + (tried.t0 - beforeTry.now) / tried.beatMs;
        ok(Math.abs(atBeat / 16 - Math.round(atBeat / 16)) < 0.02, 'en el próximo bloque de 4 compases', +atBeat.toFixed(2));
        ok(await ev(() => !document.getElementById('learn-panel').classList.contains('open')), 'PROBAR cierra la lista');
        ok(await waitFor(() => !djPilot.transition(), 45000), 'la prueba terminó');
        await sleep(600);
    }

    // ------------------------------------------------------------------ 5) lista: apagar y olvidar
    await page.click('#pl-mixes');
    await sleep(200);
    ok(await ev(() => document.getElementById('learn-panel').classList.contains('open') && document.querySelectorAll('.lp-row').length === 1), 'MIS MEZCLAS muestra tu mezcla');
    const rowTxt = await ev(() => document.querySelector('.lp-row').textContent.replace(/\s+/g, ' ').trim());
    console.log('fila:', rowTxt);
    await page.screenshot({ path: path.join(__dirname, 'learn-panel.png') });
    await page.click('.lp-row [data-act="use"]');
    await sleep(400);
    ok(await ev(() => fetch('api/mixes').then(r => r.json()).then(d => d.mixes[0].enabled === false)), 'apagarla se guarda');
    await page.click('.lp-row [data-act="del"]');
    await sleep(150);
    ok(await ev(() => /OLVIDAR/.test(document.querySelector('.lp-row [data-act="del"]').textContent)), 'borrar pide confirmación');
    await page.click('.lp-row [data-act="del"]');
    await sleep(500);
    ok(await ev(() => djLearn.list().length === 0 && document.querySelectorAll('.lp-row').length === 0), 'olvidada');
    ok(await ev(() => fetch('api/mixes').then(r => r.json()).then(d => d.mixes.length === 0)), 'olvidada en el servidor');
    await page.keyboard.press('Escape');
    await sleep(150);
    ok(await ev(() => !document.getElementById('learn-panel').classList.contains('open')), 'Esc cierra la lista');

    console.log('errores:', errors);
    ok(errors.length === 0, 'sin errores en la página');
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
