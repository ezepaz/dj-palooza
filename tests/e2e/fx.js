// Efectos de beat por deck (FLANGER, PHASER, TRANS, ROLL, PING-PONG, CRUSH): apagados no tocan
// el sonido (muestra por muestra), cada uno cambia lo que tiene que cambiar, TRANS corta a tempo
// y en la grilla, ROLL repite el pedazo exacto y al soltar el tema sigue donde iba, PING-PONG deja
// la cola al apagarlo, y los controles de pantalla (ON tocado/mantenido, división, cantidad).
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, extra) => { console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); if (!ok) fails++; };

// Captura sin demoras: un AudioWorklet guarda la entrada y la salida del efecto del deck A
// con el cuadro exacto del reloj del contexto
const CAP = `
class Cap extends AudioWorkletProcessor {
    constructor() { super(); this.on = false; this.buf = null; this.port.onmessage = e => { this.on = e.data; this.buf = null; }; }
    process(inputs) {
        const inp = inputs[0];
        if (!this.on || !inp || inp.length < 4) return true;
        if (!this.buf) { this.buf = [0, 1, 2, 3].map(() => new Float32Array(4096)); this.n = 0; this.start = currentFrame; }
        for (let c = 0; c < 4; c++) this.buf[c].set(inp[c], this.n);
        this.n += inp[0].length;
        if (this.n >= 4096) { this.port.postMessage({ start: this.start, ch: this.buf }, this.buf.map(b => b.buffer)); this.buf = null; }
        return true;
    }
}
registerProcessor('fx-cap', Cap);`;

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME, headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 }, userDataDir: path.join(__dirname, 'profile-fx'),
    });
    const page = await browser.newPage();
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    await page.evaluateOnNewDocument(() => {
        localStorage.setItem('dj_palooza_active_track', '4');
        localStorage.setItem('dj_palooza_quantize', '1');
        localStorage.removeItem('dj_palooza_fx');
        navigator.requestMIDIAccess = () => Promise.resolve({ inputs: new Map(), outputs: new Map(), onstatechange: null });
    });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    const waitFor = async (fn, ms = 15000, arg) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(fn, arg)) return true; await sleep(60); } return false; };
    console.log('cargó:', await waitFor(() => window.djApp && djApp.getSetlist().length && window.djLibrary && djLibrary.all().length
        && document.getElementById('local-player-a').readyState >= 1 && djDecks.D.A.info, 40000));
    await ev(() => { djPilot.setEnabled(false); document.body.classList.add('mixer-open'); window.dispatchEvent(new Event('resize')); djApp.ensureAudioEngine && djApp.ensureAudioEngine(); });
    await waitFor(() => djEngine.ready && djEngine.deck('A') && djEngine.deck('A').fx);

    // ---------------- Controles en pantalla
    const ui = await ev(() => {
        const box = id => document.querySelector(`.dk-fxu[data-deck="${id}"]`);
        const a = box('A');
        return {
            both: !!box('A') && !!box('B'),
            types: a ? Array.from(a.querySelectorAll('.dk-fxu-type option')).map(o => o.textContent) : [],
            midi: ['on', 'type', 'dn', 'up', 'depth'].every(k => !!document.querySelector(`[data-midi-id="A.fx.beat.${k}"]`)),
            visible: a ? a.getBoundingClientRect().width > 100 && a.getBoundingClientRect().top < 700 : false
        };
    });
    check('un efecto por deck en la barra de los decks', ui.both && ui.visible, ui);
    check('seis efectos para elegir', ui.types.join(',') === 'FLANGER,PHASER,TRANS,ROLL,PING-PONG,CRUSH', ui.types);
    check('ON, efecto, división y cantidad se pueden asignar por MIDI LEARN', ui.midi);

    // El deck A suena (compás 33) y se arma la captura
    await ev(() => {
        const t = djDecks.barTimeFor(djDecks.D.A.track, 33, 'A');
        djDecks.seek('A', t);
        if (!djDecks.isPlaying('A')) djDecks.togglePlay('A');
    });
    await waitFor(() => djDecks.isPlaying('A'));
    await ev(async code => {
        const ctx = djEngine.ctx, fx = djEngine.deck('A').fx;
        await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
        const node = new AudioWorkletNode(ctx, 'fx-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 4, channelCountMode: 'explicit', channelInterpretation: 'discrete' });
        const m = ctx.createChannelMerger(4), si = ctx.createChannelSplitter(2), so = ctx.createChannelSplitter(2);
        fx.input.connect(si); fx.output.connect(so);
        si.connect(m, 0, 0); si.connect(m, 1, 1); so.connect(m, 0, 2); so.connect(m, 1, 3);
        const mute = ctx.createGain(); mute.gain.value = 0;
        m.connect(node); node.connect(mute); mute.connect(ctx.destination);
        window.__cap = { node, blocks: [] };
        node.port.onmessage = e => window.__cap.blocks.push(e.data);
    }, CAP);
    await sleep(1500);

    const capture = ms => ev(async ms => {
        const c = window.__cap;
        c.blocks = [];
        c.node.port.postMessage(true);
        await new Promise(r => setTimeout(r, ms));
        c.node.port.postMessage(false);
        await new Promise(r => setTimeout(r, 150));
        const n = c.blocks.length * 4096;
        const L = [0, 1, 2, 3].map(() => new Float32Array(n));
        c.blocks.forEach((b, i) => b.ch.forEach((x, k) => L[k].set(x, i * 4096)));
        window.__last = { start: c.blocks.length ? c.blocks[0].start : 0, inL: L[0], inR: L[1], outL: L[2], outR: L[3], n, sr: djEngine.ctx.sampleRate };
        return { n, seconds: +(n / djEngine.ctx.sampleRate).toFixed(2) };
    }, ms);
    // Energías de entrada, salida y diferencia (desde skip segundos)
    const diff = (skip = 0) => ev(skip => {
        const c = window.__last, i0 = Math.floor(skip * c.sr);
        let ei = 0, eo = 0, ed = 0, mx = 0;
        for (let i = i0; i < c.n; i++) {
            for (const [a, b] of [[c.inL[i], c.outL[i]], [c.inR[i], c.outR[i]]]) { ei += a * a; eo += b * b; const d = b - a; ed += d * d; if (Math.abs(d) > mx) mx = Math.abs(d); }
        }
        return { eIn: +ei.toFixed(2), level: +(10 * Math.log10(eo / ei)).toFixed(1), diff: +(ed / ei).toFixed(4), maxDiff: mx };
    }, skip);
    const fx = () => ev(() => Object.assign({}, djEngine.deck('A').state.fx));

    const base = await capture(1000);
    const d0 = await diff();
    check('el deck suena y apagado el efecto no toca el sonido (muestra por muestra)', base.n > 30000 && d0.eIn > 1 && d0.maxDiff === 0, d0);

    // ---------------- FLANGER con el ON de pantalla (toque = queda prendido)
    const onBtn = await ev(() => { const r = document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-on').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.click(onBtn.x, onBtn.y);
    await sleep(250);
    const f1 = await fx();
    const uiOn = await ev(() => document.querySelector('.dk-fxu[data-deck="A"]').classList.contains('on'));
    check('tocar ON prende el efecto elegido (FLANGER) y queda prendido', f1.on && f1.type === 'flanger' && uiOn, f1);
    await capture(1200);
    const dF = await diff(0.1);
    check('FLANGER cambia el sonido sin cambiar mucho el volumen', dF.diff > 0.05 && Math.abs(dF.level) < 6, dF);
    await page.mouse.click(onBtn.x, onBtn.y);
    await sleep(400);
    await capture(600);
    const dF0 = await diff();
    check('tocar ON de nuevo lo apaga y el sonido vuelve exacto', !(await fx()).on && dF0.maxDiff === 0, dF0);

    // ---------------- Mantener ON = suena mientras lo tenés
    await page.mouse.move(onBtn.x, onBtn.y);
    await page.mouse.down();
    await sleep(600);
    const held = (await fx()).on;
    await page.mouse.up();
    await sleep(150);
    check('mantener ON: suena mientras lo tenés y al soltar se apaga', held && !(await fx()).on);

    // ---------------- PHASER, división y cantidad desde la pantalla
    await ev(() => { const s = document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-type'); s.value = 'phaser'; s.dispatchEvent(new Event('change')); });
    await ev(() => document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-up').click());
    const lab = await ev(() => document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-beats').textContent);
    await ev(() => { const r = document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-depth'); r.value = '90'; r.dispatchEvent(new Event('input')); });
    const fP = await fx();
    check('elegir PHASER, subir la división (8 → 16) y la cantidad', fP.type === 'phaser' && fP.beats === 16 && lab === '16' && Math.abs(fP.depth - 0.9) < 0.001, { fP, lab });
    await ev(() => djDecks.setFx('A', { on: true }));
    await sleep(200);
    await capture(1200);
    const dP = await diff(0.1);
    check('PHASER cambia el sonido sin cambiar mucho el volumen', dP.diff > 0.05 && Math.abs(dP.level) < 6, dP);
    await ev(() => { const s = document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-type'); s.value = 'crush'; s.dispatchEvent(new Event('change')); });
    await sleep(100);
    const fC = await fx();
    const crushUi = await ev(() => ({ beats: document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-beats').textContent, dn: document.querySelector('.dk-fxu[data-deck="A"] .dk-fxu-dn').disabled }));
    check('cambiar de efecto con el ON puesto pasa al nuevo sin apagarse (CRUSH no usa división)', fC.on && fC.type === 'crush' && crushUi.beats === '—' && crushUi.dn, { fC, crushUi });

    // ---------------- CRUSH al máximo: pocos niveles de sonido
    await ev(() => djDecks.setFx('A', { depth: 1 }));
    await sleep(200);
    await capture(500);
    const levels = await ev(() => {
        const c = window.__last, b = new Set();
        let on = 0, n = 0;
        for (let i = 0; i < c.n; i++) { if (Math.abs(c.inL[i]) < 1e-4) continue; n++; if (Math.abs(c.outL[i] * 8 - Math.round(c.outL[i] * 8)) < 1e-4) on++; if (i < 8192) b.add(c.inL[i]); }
        return { onLevels: +(on / n).toFixed(4), in: b.size };
    });
    check('CRUSH al máximo deja el sonido en 4 bits (los 17 niveles de 1/8)', levels.onLevels > 0.97 && levels.in > 500, levels);
    await ev(() => djDecks.setFx('A', { on: false, depth: 0.7 }));

    // ---------------- TRANS de ½ beat: corta a tempo, en la grilla
    await ev(() => djDecks.setFx('A', { type: 'trans', beats: 0.5, depth: 1, on: true }));
    await sleep(700);
    await capture(2500);
    const tr = await ev(() => {
        const c = window.__last, fxu = djEngine.deck('A').fx, g = fxu.grid;
        const P = 0.5 * g.beatSec, W = Math.round(0.004 * c.sr);
        const gains = [];
        for (let i = 0; i + W <= c.n; i += W) {
            let a = 0, b = 0;
            for (let j = i; j < i + W; j++) { a += c.inL[j] * c.inL[j]; b += c.outL[j] * c.outL[j]; }
            gains.push(a > 1e-7 ? Math.sqrt(b / a) : null);
        }
        const v = gains.filter(x => x !== null);
        const low = v.filter(x => x < 0.15).length / v.length, high = v.filter(x => x > 0.85).length / v.length;
        // Cortes (bajadas): dónde caen respecto de la grilla del efecto
        const falls = [];
        for (let k = 1; k < gains.length; k++) if (gains[k - 1] !== null && gains[k] !== null && gains[k - 1] >= 0.5 && gains[k] < 0.5) falls.push((c.start + k * W) / c.sr);
        const offs = falls.map(t => { let x = ((t - g.barT0) / P) % 1; if (x < 0) x += 1; return x; });
        const ang = offs.reduce((s, x) => [s[0] + Math.cos(2 * Math.PI * x), s[1] + Math.sin(2 * Math.PI * x)], [0, 0]);
        let mean = Math.atan2(ang[1], ang[0]) / (2 * Math.PI); if (mean < 0) mean += 1;
        return { P: +P.toFixed(4), low: +low.toFixed(2), high: +high.toFixed(2), cuts: falls.length, expected: Math.round(c.n / c.sr / P), fallAt: +mean.toFixed(3), errMs: +((mean - 0.5) * P * 1000).toFixed(1) };
    });
    check('TRANS ½ beat: la mitad cortado y la mitad sonando', tr.low > 0.33 && tr.low < 0.6 && tr.high > 0.33 && tr.high < 0.6, tr);
    check('...un corte por cada ½ beat', Math.abs(tr.cuts - tr.expected) <= 2, { cuts: tr.cuts, expected: tr.expected });
    check('...cada corte cae a mitad de la división, en la grilla (±6 ms)', Math.abs(tr.errMs) < 6, tr.errMs);
    // La grilla que usa el efecto contra los golpes del tema (cuánto se corre del audio)
    const kick = await ev(() => {
        const c = window.__last, g = djEngine.deck('A').fx.grid, W = Math.round(0.002 * c.sr);
        const e = [];
        for (let i = 0; i + W <= c.n; i += W) { let a = 0; for (let j = i; j < i + W; j++) a += c.inL[j] * c.inL[j]; e.push(a); }
        const offs = [];
        const per = Math.round(g.beatSec * c.sr / W);
        for (let k = 0; k + per <= e.length; k += per) {
            let best = -1, bi = 0;
            for (let j = Math.max(1, k); j < k + per; j++) { const r = e[j] - e[j - 1]; if (r > best) { best = r; bi = j; } }
            const t = (c.start + bi * W) / c.sr;
            let x = ((t - g.barT0) / g.beatSec) % 1; if (x > 0.5) x -= 1; if (x < -0.5) x += 1;
            offs.push(x * g.beatSec * 1000);
        }
        offs.sort((a, b) => a - b);
        return { medMs: +offs[Math.floor(offs.length / 2)].toFixed(1), n: offs.length };
    });
    console.log('golpes del tema contra la grilla del efecto (ms, + = el golpe llega después):', JSON.stringify(kick));
    await ev(() => djDecks.setFx('A', { on: false }));
    await sleep(300);
    await capture(400);
    check('TRANS apagado: el sonido vuelve exacto', (await diff()).maxDiff === 0);

    // ---------------- ROLL de ½ beat: repite el pedazo y al soltar el tema sigue donde iba
    await ev(() => djDecks.setFx('A', { type: 'roll', beats: 0.5, depth: 1 }));
    await sleep(1200);
    const r0 = await ev(() => ({ pos: djDecks.pos('A'), t: djEngine.ctx.currentTime, rate: djEngine.deck('A').getRate() }));
    await ev(() => djDecks.setFx('A', { on: true }));
    const seam = await ev(() => { const u = djEngine.deck('A').fx.unit; return u && { seam: u.seam, len: u.len, now: djEngine.ctx.currentTime, barT0: djEngine.deck('A').fx.grid.barT0 }; });
    await sleep(Math.max(0, (seam.seam - seam.now) * 1000) + 30);
    await capture(1600);
    const rep = await ev(len => {
        const c = window.__last, L = Math.round(len * c.sr), out = [];
        for (let k = 0; k < 3; k++) {
            const a0 = 600 + k * L, b0 = a0 + L;
            if (b0 + L > c.n) break;
            let num = 0, da = 0, db = 0;
            for (let i = 0; i < L - 1200; i++) { const p = c.outL[a0 + i], q = c.outL[b0 + i]; num += p * q; da += p * p; db += q * q; }
            out.push(+(num / Math.sqrt(da * db)).toFixed(4));
        }
        let ni = 0, ai = 0, bi = 0;
        for (let i = 0; i < L - 1200; i++) { const p = c.inL[600 + i], q = c.inL[600 + L + i]; ni += p * q; ai += p * p; bi += q * q; }
        return { out, inCorr: +(ni / Math.sqrt(ai * bi)).toFixed(3) };
    }, seam.len);
    const grid = ((seam.seam - seam.barT0) / seam.len) % 1;
    check('ROLL arranca en un borde de la división', Math.min(grid, 1 - grid) < 1e-3, +grid.toFixed(5));
    check('ROLL repite exactamente el mismo pedazo vuelta tras vuelta', rep.out.length >= 2 && rep.out.every(x => x > 0.995), rep);
    check('...mientras el tema sigue corriendo abajo (lo de abajo no se repite)', rep.inCorr < 0.9, rep.inCorr);
    await ev(() => djDecks.setFx('A', { on: false }));
    const r1 = await ev(() => ({ pos: djDecks.pos('A'), t: djEngine.ctx.currentTime }));
    const slip = (r1.pos - r0.pos) - (r1.t - r0.t) * r0.rate;
    check('al soltar el ROLL el tema está donde tenía que estar (sin volver atrás)', Math.abs(slip) < 0.08, +slip.toFixed(3));
    await sleep(200);
    await capture(500);
    check('ROLL apagado: el sonido vuelve exacto', (await diff()).maxDiff === 0);

    // ---------------- PING-PONG: eco que va de un lado al otro; la cola sigue al apagarlo
    await ev(() => djDecks.setFx('A', { type: 'pingpong', beats: 0.25, depth: 0.8, on: true }));
    await sleep(1200);
    await ev(() => djDecks.setFx('A', { on: false }));
    await sleep(250);
    await capture(500);
    const tail = await diff();
    check('PING-PONG apagado: la cola del eco sigue sonando un rato', tail.diff > 0.01, tail);
    const tailS = await ev(() => Math.min(8, 24 * 0.25 * djEngine.deck('A').fx.grid.beatSec));
    await sleep(tailS * 1000 + 1300);
    await capture(500);
    check('...y después se apaga sola y el sonido vuelve exacto', (await diff()).maxDiff === 0, { tailS: +tailS.toFixed(2) });

    check('sin errores en la página', errors.length === 0, errors.slice(0, 3));
    await ev(() => djDecks.isPlaying('A') && djDecks.togglePlay('A'));
    console.log(fails ? `${fails} FALLAS` : 'TODO OK');
    await browser.close();
    process.exitCode = fails ? 1 : 0;
})().catch(e => { console.error('FALLO', e); process.exit(1); });
