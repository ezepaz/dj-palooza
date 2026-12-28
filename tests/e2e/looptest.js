// Prueba del looper sin cortes, stems y modo bajo en Chrome real (puerto 8010)
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const TID = process.argv[2] || '2hC5ZmmCldc';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); if (!ok) fails++; };

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<audio id="local-player-a"></audio><audio id="local-player-b"></audio>
<script>
window.__tracks = {}; window.__lib = {};
window.djApp = { deckTrack: id => window.__tracks[id] || null, state: () => ({ activeDeck: 'A', isTransitioning: false }) };
window.djLibrary = { get: id => window.__lib[id] };
</script>
<script src="/audio-engine.js"></script>
<script src="/deck-ui.js"></script>
</body></html>`;

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required'],
        userDataDir: path.join(__dirname, 'profile-loop'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.setRequestInterception(true);
    page.on('request', r => {
        if (r.url().endsWith('/__looptest.html')) r.respond({ status: 200, contentType: 'text/html', body: PAGE });
        else r.continue();
    });
    await page.goto(BASE + '/__looptest.html');
    const ev = (fn, ...a) => page.evaluate(fn, ...a);

    const info = await ev(async tid => {
        const lib = (await (await fetch('/api/library')).json()).tracks;
        const t = lib.find(x => x.id === tid);
        window.__lib[tid] = Object.assign({ analyzed: true }, t);
        window.__tracks.A = { title: t.title, libraryId: tid, bpm: t.bpm, entryBar: 1 };
        djEngine.init({ A: document.getElementById('local-player-a'), B: document.getElementById('local-player-b') });
        await djEngine.resume();
        for (let i = 0; i < 50 && !djEngine.looperReady; i++) await new Promise(r => setTimeout(r, 100));
        return { bpm: t.bpm, off: t.gridOffset, stems: t.stems, gain: t.stemsGain, looper: djEngine.looperReady, sr: djEngine.sampleRate };
    }, TID);
    console.log('info', JSON.stringify(info));

    // Captura del master (canal izquierdo) desde el hilo del audio: cada pedazo con su cuadro exacto.
    // (Un ScriptProcessor corre en el hilo de la página: si la página se demora, pierde pedazos y todo
    // lo que sigue queda corrido; eso parecía un loop que no repetía.)
    await ev(async () => {
        const ctx = djEngine.ctx;
        const code = `class CapPrueba extends AudioWorkletProcessor {
            constructor() { super(); this.b = new Float32Array(4096); this.n = 0; this.f = 0; }
            process(inputs) {
                const ch = inputs[0] && inputs[0][0];
                if (this.n === 0) this.f = currentFrame;
                if (ch) this.b.set(ch, this.n); // sin canales es silencio: el pedazo ya está en 0
                this.n += ch ? ch.length : 128;
                if (this.n >= this.b.length) {
                    this.port.postMessage({ f: this.f, d: this.b }, [this.b.buffer]);
                    this.b = new Float32Array(4096); this.n = 0;
                }
                return true;
            }
        }
        registerProcessor('cap-prueba', CapPrueba);`;
        await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
        const node = new AudioWorkletNode(ctx, 'cap-prueba', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        window.__cap = { on: false, blocks: [] };
        node.port.onmessage = e => { if (window.__cap.on) window.__cap.blocks.push(e.data); };
        djEngine.masterOut.connect(node);
        node.connect(ctx.destination);
        window.__capNode = node;
        // Lo grabado, cada pedazo en su lugar; holes = cuadros que faltan (no debería faltar ninguno)
        window.__capAudio = () => {
            const B = window.__cap.blocks.slice().sort((a, b) => a.f - b.f);
            if (!B.length) return { x: new Float32Array(0), s: 0, holes: 0 };
            const s = B[0].f, last = B[B.length - 1];
            const x = new Float32Array(last.f + last.d.length - s);
            let holes = 0, prev = s;
            B.forEach(b => { if (b.f > prev) holes += b.f - prev; x.set(b.d, b.f - s); prev = b.f + b.d.length; });
            return { x, s, holes };
        };
    });

    // Carga del archivo de stems
    await ev(async (tid, gain) => {
        const el = document.getElementById('local-player-a');
        djEngine.deck('A').setStems(true, gain);
        el.src = 'stems/' + tid + '.ogg';
        await new Promise(r => el.addEventListener('canplaythrough', r, { once: true }));
    }, TID, info.gain);

    const startAt = info.off + 40 * (240 / info.bpm); // compás 41
    // Escenario 1: loop de 1 compás armado tocando de corrido (debería ser sin cortes desde la 1ª vuelta)
    const r1 = await ev(async (t0) => {
        const el = document.getElementById('local-player-a');
        el.currentTime = t0;
        await el.play();
        await new Promise(r => setTimeout(r, 2500));
        window.__cap.blocks = []; window.__cap.on = true;
        const log = [];
        djDecks.loopBars('A', 1);
        const L = djDecks.D.A.loop;
        const t1 = performance.now();
        while (performance.now() - t1 < 9000) {
            await new Promise(r => setTimeout(r, 50));
            const wl = djDecks.D.A.wl;
            if (wl && !log.find(x => x.at === wl.at)) log.push({ at: wl.at, len: wl.len, from: wl.from });
        }
        const exitF = djEngine.frameNow();
        djDecks.loopExit('A');
        await new Promise(r => setTimeout(r, 3000));
        window.__cap.on = false;
        return { loop: L, log, exitF, posAfter: djDecks.pos('A'), el: el.currentTime };
    }, startAt);
    console.log('escenario1', JSON.stringify(r1));

    const analyze = (fromF = 0) => ev(fromF => {
        const sr = djEngine.sampleRate;
        const { x, s, holes } = window.__capAudio();
        const n = x.length;
        // Huecos: ventanas de 3 ms casi en silencio entre ventanas con señal
        const W = Math.round(sr * 0.003);
        const rms = [];
        for (let i = 0; i + W <= n; i += W) { let s = 0; for (let j = i; j < i + W; j++) s += x[j] * x[j]; rms.push(Math.sqrt(s / W)); }
        const gaps = [];
        for (let i = 3; i < rms.length - 3; i++) {
            const ctx = Math.max(rms[i - 3], rms[i + 3]);
            if (ctx > 0.02 && rms[i] < ctx * 0.06 && s + i * W >= fromF) gaps.push(((s + i * W) / sr).toFixed(3));
        }
        // Saltos bruscos de muestra (clicks)
        let maxJump = 0, jumps = 0;
        for (let i = 1; i < n; i++) { const d = Math.abs(x[i] - x[i - 1]); if (d > maxJump) maxJump = d; if (d > 0.35) jumps++; }
        return { seconds: (n / sr).toFixed(2), start: s, holes, gaps: gaps.slice(0, 20), nGaps: gaps.length, maxJump: maxJump.toFixed(3), jumps };
    }, fromF);
    const a1 = await analyze();
    console.log('analisis1', JSON.stringify(a1));
    check('looper sin cortes disponible', info.looper);
    check('loop de 1 compás tocando de corrido: el looper se activa', r1.log.length >= 1, r1.log.length);
    check('...sin huecos en el audio', a1.nGaps === 0, a1.gaps.slice(0, 5));

    // Repetición exacta entre vueltas: correlación de una vuelta con la siguiente
    const rep = await ev((log, exitF) => {
        if (!log.length) return null;
        const { x, s } = window.__capAudio();
        const n = x.length;
        const { at, len } = log[0];
        const out = [];
        for (let k = 0; k <= 3; k++) {
            const a0 = at + k * len - s + 400, b0 = a0 + len; // saltear el fundido
            // Las dos vueltas enteras dentro del loop (después de salir, el tema sigue de corrido)
            if (b0 + len - 800 > n || at + (k + 2) * len > exitF) break;
            let num = 0, da = 0, db = 0;
            for (let i = 0; i < len - 800; i++) { const p = x[a0 + i], q = x[b0 + i]; num += p * q; da += p * p; db += q * q; }
            out.push((num / Math.sqrt(da * db)).toFixed(5));
        }
        return out;
    }, r1.log, r1.exitF);
    console.log('repeticion', JSON.stringify(rep));
    check('cada vuelta repite exactamente la anterior', !!rep && rep.length >= 2 && rep.every(c => +c > 0.99), rep);

    // Escenario 2: loop justo después de un salto (1ª vuelta saltando, después sin cortes)
    const r2 = await ev(async (t0) => {
        const el = document.getElementById('local-player-a');
        djDecks.seek('A', t0);
        await new Promise(r => setTimeout(r, 600));
        window.__cap.blocks = []; window.__cap.on = true;
        djDecks.setLoop('A', djDecks.snapBeat('A', t0, 'floor'), djDecks.snapBeat('A', t0, 'floor') + 240 / djDecks.deckGrid('A').bpm, 1);
        const log = [];
        const t1 = performance.now();
        while (performance.now() - t1 < 9000) {
            await new Promise(r => setTimeout(r, 50));
            const wl = djDecks.D.A.wl;
            if (wl && !log.find(x => x.at === wl.at)) log.push({ at: wl.at, f: djEngine.frameNow() });
        }
        window.__cap.on = false;
        djDecks.loopExit('A');
        await new Promise(r => setTimeout(r, 500));
        return { log };
    }, startAt + 30);
    console.log('escenario2', JSON.stringify(r2));
    // La 1ª vuelta salta (el principio del loop no llegó a grabarse); desde que entra el looper, sin cortes
    const a2 = await analyze(r2.log.length ? r2.log[0].at - Math.round(0.02 * info.sr) : 0);
    console.log('analisis2', JSON.stringify(a2));
    check('loop justo después de un salto: el looper entra', r2.log.length >= 1, r2.log.length);
    check('...y desde ahí, sin huecos en el audio', a2.nGaps === 0, a2.gaps.slice(0, 5));
    // Si esto falla, la que falló es la medición (no el looper)
    check('la grabación de la prueba no perdió pedazos', a1.holes === 0 && a2.holes === 0, { escenario1: a1.holes, escenario2: a2.holes });

    // Modo bajo / solo bajo: energía por bandas del master
    const bands = await ev(async () => {
        const ctx = djEngine.ctx;
        const an = ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0;
        djEngine.masterOut.connect(an);
        const buf = new Float32Array(an.frequencyBinCount);
        const measure = async () => {
            const acc = { low: 0, high: 0 }; let k = 0;
            for (let i = 0; i < 25; i++) {
                await new Promise(r => setTimeout(r, 80));
                an.getFloatFrequencyData(buf);
                let lo = 0, hi = 0;
                for (let b = 0; b < buf.length; b++) {
                    const f = b * ctx.sampleRate / an.fftSize, p = Math.pow(10, buf[b] / 10);
                    if (f > 35 && f < 160) lo += p; else if (f > 600 && f < 8000) hi += p;
                }
                acc.low += lo; acc.high += hi; k++;
            }
            return { low: (10 * Math.log10(acc.low / k)).toFixed(1), high: (10 * Math.log10(acc.high / k)).toFixed(1) };
        };
        const res = {};
        // Con un loop de 1 compás andando, los tres modos miden exactamente el mismo audio
        djDecks.loopBars('A', 1);
        for (let i = 0; i < 80 && !djDecks.D.A.wl; i++) await new Promise(r => setTimeout(r, 50));
        res.looper = !!djDecks.D.A.wl;
        djEngine.setBassMode('normal'); await new Promise(r => setTimeout(r, 300)); res.normal = await measure();
        djEngine.setBassMode('off'); await new Promise(r => setTimeout(r, 300)); res.sinBajo = await measure();
        djEngine.setBassMode('solo'); await new Promise(r => setTimeout(r, 300)); res.soloBajo = await measure();
        djEngine.setBassMode('normal');
        djDecks.loopExit('A');
        // Eco: sigue sonando después de pausar
        djDecks.toggleEcho('A', true);
        await new Promise(r => setTimeout(r, 1200));
        document.getElementById('local-player-a').pause();
        djDecks.toggleEcho('A', false);
        await new Promise(r => setTimeout(r, 400));
        res.ecoCola = await measure();
        await new Promise(r => setTimeout(r, 3500));
        res.ecoFin = await measure();
        return res;
    });
    console.log('bandas', JSON.stringify(bands));
    console.log('errores', JSON.stringify(errors.slice(0, 20)));
    const db = (x, k) => parseFloat(x[k]);
    // Sin el stem de bajo, los graves bajan lo que aporta el bajo (lo que suena en SOLO BAJO). Cuánto depende
    // del tema (con mucho bombo, poco): se calcula de las mismas medidas, sobre el mismo compás en loop.
    const lin = v => Math.pow(10, parseFloat(v) / 10);
    const expected = 10 * Math.log10(Math.max(1e-6, 1 - lin(bands.soloBajo.low) / lin(bands.normal.low)));
    check('MODO BAJO saca el bajo (stems)', bands.looper && expected < -1 && db(bands.sinBajo, 'low') <= db(bands.normal, 'low') + expected + 0.5,
        { normal: bands.normal.low, sinBajo: bands.sinBajo.low, soloBajo: bands.soloBajo.low, esperado: expected.toFixed(1) });
    check('SOLO BAJO saca lo demás', db(bands.soloBajo, 'high') < db(bands.normal, 'high') - 10, { normal: bands.normal.high, soloBajo: bands.soloBajo.high });
    check('el eco sigue sonando después de pausar y después se apaga', db(bands.ecoCola, 'high') > db(bands.ecoFin, 'high') + 10, { cola: bands.ecoCola.high, fin: bands.ecoFin.high });
    check('sin errores en la página', !errors.some(e => e.startsWith('pageerror')), errors.slice(0, 3));
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
    process.exitCode = fails ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
