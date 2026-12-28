// =============================================================================
// DJ PALOOZA — Motor de audio (Web Audio API)
// -----------------------------------------------------------------------------
// Grafo por deck:
//   <audio> → looper (loop-worklet.js, loops sin cortes) → declick
//          → split 4 canales → [música sin bajo] + [bajo] (stems) → trim
//          → corte de graves (modo bajo sin stems) → EQ isolator 3 bandas (LR4)
//          → filtro HPF/LPF → fader canal → crossfader → bus master → master → limitador
//   (post-EQ/filtro, pre-fader) → envío CUE → bus auriculares
//   (post-filtro, antes del fader y del CUE) → efectos de beat (FLANGER, PHASER, TRANS,
//   ROLL, PING-PONG, CRUSH; apagados la señal pasa directo)
//   (post-crossfader) → eco a tempo / envío de reverb → bus de efectos → master
//   (la cola del eco sigue sonando aunque se baje el fader: "echo out")
//
// Stems: archivo OGG de 4 canales [L-bajo, R-bajo, bajo, bajo] generado por bass.py.
// MODO BAJO saca el bajo original del tema (queda el bombo y todo lo demás)
// para que el bajista toque encima; SOLO BAJO deja solo el bajo para estudiarlo.
//
// Salida:
//   'stereo' : master estéreo a la placa (cue sin salida física)
//   'split'  : master mono a la izquierda, cue mono a la derecha (auriculares)
//   'quad'   : placa de 4 canales: master en 1/2, cue en 3/4
// =============================================================================

(function () {
    'use strict';

    const XOVER_LOW = 250;     // Hz, cruce graves/medios
    const XOVER_HIGH = 2500;   // Hz, cruce medios/agudos
    const FILTER_MIN_LPF = 120;
    const FILTER_MAX_HPF = 6000;

    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const KL_ZONE = 0.003; // ver DeckChannel.playAt
    const LOOPER_SECONDS = 72;  // memoria del looper por deck (loops de hasta ~70 s)

    // Ganancia de EQ: knob 0..1, centro 0.5 = 0 dB. 0 = kill, 1 = +6 dB.
    function eqKnobToGain(k) {
        if (k <= 0.001) return 0;
        if (k < 0.5) {
            // De -∞ (kill) a 0 dB con curva logarítmica (-40 dB cerca de cero)
            const db = -40 * Math.pow(1 - k / 0.5, 1.6);
            return Math.pow(10, db / 20);
        }
        const db = 6 * ((k - 0.5) / 0.5);
        return Math.pow(10, db / 20);
    }

    // Trim: knob 0..1, centro 0.5 = 0 dB, rango -12..+12 dB
    function trimKnobToGain(k) {
        return Math.pow(10, ((k - 0.5) * 24) / 20);
    }

    // Fader de canal 0..1 con curva tipo audio (aprox. -∞ .. 0 dB)
    function faderToGain(v) {
        return v <= 0 ? 0 : Math.pow(v, 2);
    }

    // Curvas de crossfader. x: 0 = todo A, 1 = todo B
    const XFADER_CURVES = {
        // Potencia constante: sin bajón de volumen en el medio
        smooth(x) {
            return [Math.cos(x * Math.PI / 2), Math.cos((1 - x) * Math.PI / 2)];
        },
        // Ambos a tope en casi todo el recorrido, corte en los extremos (scratch)
        sharp(x) {
            const cut = 0.06;
            const a = x >= 1 - cut ? (1 - x) / cut : 1;
            const b = x <= cut ? x / cut : 1;
            return [clamp(a, 0, 1), clamp(b, 0, 1)];
        },
        // Lineal (comportamiento original de dj-palooza)
        linear(x) {
            return [1 - x, x];
        }
    };

    function lr4(ctx, type, freq) {
        // Linkwitz-Riley de 4º orden = dos Butterworth de 2º orden en cascada
        const a = ctx.createBiquadFilter();
        const b = ctx.createBiquadFilter();
        a.type = b.type = type;
        a.frequency.value = b.frequency.value = freq;
        a.Q.value = b.Q.value = Math.SQRT1_2;
        a.connect(b);
        return { input: a, output: b };
    }

    function smoothSet(param, value, ctx, tc = 0.012) {
        // Evita clicks al mover knobs/faders
        param.setTargetAtTime(value, ctx.currentTime, tc);
    }

    // ---------------------------------------------------------------------
    // Efectos de beat (insert por deck, después del filtro: se escuchan también
    // por auriculares). FLANGER y PHASER barren a tempo, TRANS corta a tempo,
    // ROLL repite el pedazo que acaba de sonar mientras el tema sigue corriendo
    // abajo (al soltar vuelve donde tenía que estar), PING-PONG es un eco que va
    // de un lado al otro y CRUSH baja los bits. Apagados, la señal pasa directo.
    // ---------------------------------------------------------------------
    const FX_TYPES = ['flanger', 'phaser', 'trans', 'roll', 'pingpong', 'crush'];
    const FX_X = 0.004; // s: fundido de entrada/salida de los efectos

    // Cambio de un parámetro con rampa corta desde su valor en ese momento
    function rampTo(param, v, ctx, at, dur = FX_X) {
        const t = Math.max(at || 0, ctx.currentTime);
        if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
        else { param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); }
        param.linearRampToValueAtTime(v, t + dur);
    }
    let softSquare = null;
    // Cuadrada suave (−0,5..0,5) para los cortes del TRANS: sin clicks en los bordes
    function softSquareCurve() {
        if (softSquare) return softSquare;
        const n = 1025, k = 9, c = new Float32Array(n);
        for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = 0.5 * Math.tanh(k * x) / Math.tanh(k); }
        return (softSquare = c);
    }
    const crushCurves = {};
    function crushCurve(bits) {
        if (crushCurves[bits]) return crushCurves[bits];
        const n = 8193, half = Math.pow(2, bits - 1), c = new Float32Array(n);
        for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.round(x * half) / half; }
        return (crushCurves[bits] = c);
    }
    function dropNodes(nodes, ms) {
        setTimeout(() => nodes.forEach(n => {
            try { if (n.stop) n.stop(); } catch (e) { }
            try { n.disconnect(); } catch (e) { }
        }), ms);
    }

    class BeatFx {
        constructor(engine) {
            const ctx = engine.ctx;
            this.engine = engine;
            this.ctx = ctx;
            this.input = ctx.createGain();
            this.output = ctx.createGain();
            this.dry = ctx.createGain();
            this.input.connect(this.dry);
            this.dry.connect(this.output);
            this.state = { type: 'flanger', on: false, beats: 16, depth: 0.7 };
            this.grid = { barT0: 0, beatSec: 0.5 };
            this.unit = null;      // efecto sonando
            this.rollLine = null;  // ROLL (loop-worklet.js): graba siempre lo último que sonó
        }

        // Grilla del deck: barT0 = tiempo del contexto de un 1 de compás (puede ser pasado),
        // beatSec = duración del beat con el pitch
        setGrid(g) {
            if (this.state.type === 'roll') this._ensureRollLine();
            if (!g || !(g.beatSec > 0) || !isFinite(g.barT0)) return;
            const old = this.grid.beatSec;
            this.grid = { barT0: g.barT0, beatSec: g.beatSec };
            const u = this.unit;
            if (u && u.retime && Math.abs(old - g.beatSec) / old > 0.001) u.retime();
        }
        period() { return Math.max(0.01, this.state.beats * this.grid.beatSec); }
        // Borde de la división (en beats) en tiempo del contexto: el próximo, o el anterior con prev
        boundary(div, prev) {
            const g = this.grid, now = this.ctx.currentTime;
            const P = Math.max(0.005, div * g.beatSec);
            const k = (now - g.barT0) / P;
            return g.barT0 + (prev ? Math.floor(k) : Math.ceil(k)) * P;
        }

        set({ type, on, beats, depth } = {}) {
            const s = this.state;
            if (type && FX_TYPES.includes(type) && type !== s.type) {
                if (this.unit) this._stop();
                s.type = type;
            }
            if (s.type === 'roll') this._ensureRollLine();
            const beatsChanged = beats > 0 && beats !== s.beats;
            if (beats > 0) s.beats = beats;
            const depthChanged = depth !== undefined && clamp(depth, 0, 1) !== s.depth;
            if (depth !== undefined) s.depth = clamp(depth, 0, 1);
            const want = on === undefined ? s.on : !!on;
            const u = this.unit;
            if (want && u) {
                if (beatsChanged && u.rebeat) u.rebeat();
                else if (beatsChanged && u.retime) u.retime();
                if (depthChanged && u.redepth) u.redepth();
            }
            if (want && !this.unit) this._start();
            else if (!want && this.unit) this._stop();
            s.on = want;
        }

        _start() {
            const b = { flanger: this._flanger, phaser: this._phaser, trans: this._trans, roll: this._roll, pingpong: this._pingpong, crush: this._crush }[this.state.type];
            this.unit = b.call(this);
        }
        _stop() {
            const u = this.unit;
            this.unit = null;
            if (u) u.stop();
        }

        // Desconecta la entrada de un efecto cuando ya bajó (cortarla antes deja un click)
        _unplug(node, ms) {
            setTimeout(() => { try { this.input.disconnect(node); } catch (e) { } }, ms);
        }

        // Directo y efecto con el nivel de la perilla (0 = sin efecto)
        _mix(wet, wetK, dryK, dur = 0.03) {
            rampTo(wet.gain, wetK, this.ctx, 0, dur);
            rampTo(this.dry.gain, dryK, this.ctx, 0, dur);
        }

        _flanger() {
            const ctx = this.ctx, s = this.state;
            const send = ctx.createGain(), wet = ctx.createGain();
            wet.gain.value = 0;
            const d = ctx.createDelay(0.05);
            d.delayTime.value = 0.0065;                   // 3..10 ms (con realimentación no baja de un bloque)
            const fb = ctx.createGain();
            fb.gain.value = 0.55;
            const lfo = ctx.createOscillator();
            lfo.type = 'triangle';
            lfo.frequency.value = 1 / this.period();
            const lg = ctx.createGain();
            lg.gain.value = 0.0035;
            lfo.connect(lg); lg.connect(d.delayTime);
            this.input.connect(send); send.connect(d); d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(this.output);
            lfo.start();
            const lv = () => this._mix(wet, 0.6 * s.depth, 1 - 0.3 * s.depth);
            lv();
            return {
                retime: () => lfo.frequency.setTargetAtTime(1 / this.period(), ctx.currentTime, 0.05),
                redepth: lv,
                stop: () => { this._mix(wet, 0, 1); this._unplug(send, 150); dropNodes([send, d, fb, wet, lfo, lg], 150); }
            };
        }

        _phaser() {
            const ctx = this.ctx, s = this.state;
            const send = ctx.createGain(), wet = ctx.createGain();
            wet.gain.value = 0;
            const lfo = ctx.createOscillator();
            lfo.type = 'sine';
            lfo.frequency.value = 1 / this.period();
            const lg = ctx.createGain();
            lg.gain.value = 1700;                         // ± 1,4 octavas alrededor de 850 Hz
            lfo.connect(lg);
            const aps = [];
            let prev = send;
            for (let i = 0; i < 6; i++) {
                const ap = ctx.createBiquadFilter();
                ap.type = 'allpass';
                ap.frequency.value = 850;
                ap.Q.value = 0.55;
                lg.connect(ap.detune);
                prev.connect(ap);
                prev = ap;
                aps.push(ap);
            }
            prev.connect(wet); wet.connect(this.output);
            this.input.connect(send);
            lfo.start();
            const lv = () => this._mix(wet, 0.6 * s.depth, 1 - 0.4 * s.depth);
            lv();
            return {
                retime: () => lfo.frequency.setTargetAtTime(1 / this.period(), ctx.currentTime, 0.05),
                redepth: lv,
                stop: () => { this._mix(wet, 0, 1); this._unplug(send, 150); dropNodes([send, wet, lfo, lg].concat(aps), 150); }
            };
        }

        // TRANS: el directo se corta a tempo. Arranca en el próximo borde (la primera mitad
        // de cada vuelta suena, la segunda se corta). Coseno: arranca en la meseta, sin click.
        _trans() {
            const ctx = this.ctx, s = this.state;
            const P = this.period();
            const lfo = ctx.createOscillator();
            lfo.setPeriodicWave(ctx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0]), { disableNormalization: true }));
            lfo.frequency.value = 1 / P;
            const sh = ctx.createWaveShaper();
            sh.curve = softSquareCurve();
            const lg = ctx.createGain();
            lg.gain.value = s.depth;
            lfo.connect(sh); sh.connect(lg); lg.connect(this.dry.gain);
            let at = this.boundary(Math.min(s.beats, 1));
            if (at < ctx.currentTime + 0.01) at += Math.min(s.beats, 1) * this.grid.beatSec;
            const ts = at + P / 4;                        // el primer corte cae en at + P/2
            const g = this.dry.gain;
            rampTo(g, 1, ctx, 0, 0.01);
            g.setValueAtTime(1, ts);
            g.setValueAtTime(1 - s.depth / 2, ts);
            lfo.start(ts);
            return {
                retime: () => lfo.frequency.setTargetAtTime(1 / this.period(), ctx.currentTime, 0.02),
                redepth: () => {
                    if (ctx.currentTime < ts) { lg.gain.value = s.depth; g.cancelScheduledValues(ts); g.setValueAtTime(1, ts); g.setValueAtTime(1 - s.depth / 2, ts); return; }
                    rampTo(lg.gain, s.depth, ctx, 0, 0.02);
                    rampTo(g, 1 - s.depth / 2, ctx, 0, 0.02);
                },
                stop: () => {
                    rampTo(lg.gain, 0, ctx, 0, 0.006);
                    rampTo(g, 1, ctx, 0, 0.006);
                    dropNodes([lfo, sh, lg], 60);
                }
            };
        }

        // Memoria del ROLL: un AudioWorklet que graba siempre (hace falta el módulo del looper)
        _ensureRollLine() {
            if (this.rollLine) return this.rollLine;
            if (!this.engine.looperReady) return null;
            const ctx = this.ctx;
            let node;
            try {
                node = new AudioWorkletNode(ctx, 'dj-roll', {
                    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
                    channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
                    processorOptions: { seconds: 4.5 }
                });
            } catch (e) { return null; }
            const wet = ctx.createGain();
            wet.gain.value = 0;
            this.input.connect(node); node.connect(wet); wet.connect(this.output);
            this.rollLine = { node, wet, since: ctx.currentTime };
            return this.rollLine;
        }

        // ROLL: el pedazo de la división que está sonando se repite desde su próximo borde,
        // con precisión de muestra. El tema sigue corriendo abajo: al soltar vuelve el directo.
        _roll() {
            const ctx = this.ctx, s = this.state, R = this._ensureRollLine();
            if (!R) return { stop: () => { } };           // sin AudioWorklet no hay ROLL
            const sr = ctx.sampleRate, now = ctx.currentTime;
            const len = Math.max(256, Math.round(clamp(this.period(), 0.02, 4) * sr));
            const L = len / sr;
            let b0 = this.boundary(s.beats, true);
            let seam = b0 + L;
            while (seam < now + 0.012 || b0 < R.since + 0.005) { b0 += L; seam += L; }
            const atF = Math.round(seam * sr);
            seam = atF / sr;
            R.node.port.postMessage({ type: 'roll', from: atF - len, len, at: atF });
            const wg = R.wet.gain, dg = this.dry.gain;
            wg.cancelScheduledValues(now);
            wg.setValueAtTime(wg.value, now);
            wg.setValueAtTime(0, seam);
            wg.linearRampToValueAtTime(s.depth, seam + FX_X);
            dg.cancelScheduledValues(now);
            dg.setValueAtTime(dg.value, now);
            dg.setValueAtTime(1, seam);
            dg.linearRampToValueAtTime(1 - s.depth, seam + FX_X);
            const unit = {
                seam, len: L,
                redepth: () => {
                    if (ctx.currentTime < seam + FX_X) return;
                    rampTo(wg, s.depth, ctx, 0, 0.02);
                    rampTo(dg, 1 - s.depth, ctx, 0, 0.02);
                },
                stop: () => {
                    const t = ctx.currentTime;
                    rampTo(wg, 0, ctx, t, FX_X);
                    rampTo(dg, 1, ctx, t, FX_X);
                    const stopF = Math.round((t + FX_X + 0.003) * sr);
                    R.node.port.postMessage({ type: 'stop', at: stopF });
                    if (stopF > atF) R.since = stopF / sr; // la memoria se vuelve a llenar desde ahí
                }
            };
            // Otra división con el ROLL puesto: suelta y arranca de nuevo con la nueva
            unit.rebeat = () => {
                unit.stop();
                setTimeout(() => { if (this.unit === unit) this.unit = this._roll(); }, 15);
            };
            return unit;
        }

        _pingpong() {
            const ctx = this.ctx, s = this.state;
            const send = ctx.createGain();
            send.channelCount = 1;                        // a mono, y el eco va de un lado al otro
            send.channelCountMode = 'explicit';
            const T = clamp(this.period(), 0.03, 2);
            const dL = ctx.createDelay(2.5), dR = ctx.createDelay(2.5);
            dL.delayTime.value = dR.delayTime.value = T;
            const fb = ctx.createGain();
            const pL = ctx.createStereoPanner(), pR = ctx.createStereoPanner();
            pL.pan.value = -1; pR.pan.value = 1;
            const wet = ctx.createGain();
            wet.gain.value = 0;
            this.input.connect(send); send.connect(dL); dL.connect(pL); dL.connect(dR); dR.connect(pR); dR.connect(fb); fb.connect(dL);
            pL.connect(wet); pR.connect(wet); wet.connect(this.output);
            const lv = () => {
                rampTo(wet.gain, 0.75 * s.depth, ctx, 0, 0.03);
                rampTo(fb.gain, 0.3 + 0.3 * s.depth, ctx, 0, 0.03);
            };
            lv();
            return {
                retime: () => {
                    const T2 = clamp(this.period(), 0.03, 2);
                    dL.delayTime.setTargetAtTime(T2, ctx.currentTime, 0.04);
                    dR.delayTime.setTargetAtTime(T2, ctx.currentTime, 0.04);
                },
                redepth: lv,
                // Al apagarlo deja de entrar sonido y la cola se apaga sola
                stop: () => {
                    rampTo(send.gain, 0, ctx, 0, 0.01);
                    const tail = Math.min(8, T * 24);
                    rampTo(wet.gain, 0, ctx, ctx.currentTime + tail, 0.8);
                    this._unplug(send, 50);
                    dropNodes([send, dL, dR, fb, pL, pR, wet], (tail + 1) * 1000);
                }
            };
        }

        _crush() {
            const ctx = this.ctx, s = this.state;
            const send = ctx.createGain(), wet = ctx.createGain();
            wet.gain.value = 0;
            const sh = ctx.createWaveShaper();
            sh.oversample = 'none';
            const bits = () => Math.round(8 - 4 * s.depth);
            let cur = bits();
            sh.curve = crushCurve(cur);
            this.input.connect(send); send.connect(sh); sh.connect(wet); wet.connect(this.output);
            const lv = () => {
                if (bits() !== cur) { cur = bits(); sh.curve = crushCurve(cur); }
                this._mix(wet, s.depth, 1 - s.depth);
            };
            lv();
            return {
                redepth: lv,
                stop: () => { this._mix(wet, 0, 1); this._unplug(send, 150); dropNodes([send, sh, wet], 150); }
            };
        }
    }

    // ---------------------------------------------------------------------
    // Deck / canal
    // ---------------------------------------------------------------------
    class DeckChannel {
        constructor(engine, id, mediaEl) {
            this.engine = engine;
            this.id = id;
            this.el = mediaEl;
            const ctx = engine.ctx;

            this.state = {
                trim: 0.5, hi: 0.5, mid: 0.5, low: 0.5,
                killHi: false, killMid: false, killLow: false,
                filter: 0, fader: 1, cue: false,
                pitch: 0, pitchRange: 8, keylock: true,
                bass: engine.state.bassMode || 'normal', echo: false, reverb: false,
                echoTime: 0.5, echoFb: 0.55,
                fx: { type: 'flanger', on: false, beats: 16, depth: 0.7 }
            };
            // Si el deck ya tenía cargado un archivo de stems antes de crear el motor
            const sg = parseFloat(mediaEl.dataset.stemsGain);
            this.stems = mediaEl.dataset.stems === '1' ? { on: true, gain: sg > 0 ? sg : 1 } : { on: false, gain: 1 };
            this.looper = null;

            // El volumen del elemento queda fijo: todo se controla en el grafo
            mediaEl.volume = 1;
            mediaEl.preservesPitch = true;
            mediaEl.mozPreservesPitch = true;
            mediaEl.webkitPreservesPitch = true;

            this.source = ctx.createMediaElementSource(mediaEl);

            // --- Entrada: declick (fundidos cortos al saltar) y separación de stems ---
            this.declick = ctx.createGain();
            this.source.connect(this.declick);
            this.split = ctx.createChannelSplitter(4);
            this.mNo = ctx.createChannelMerger(2);
            this.mBass = ctx.createChannelMerger(2);
            this.split.connect(this.mNo, 0, 0);
            this.split.connect(this.mNo, 1, 1);
            this.split.connect(this.mBass, 2, 0);
            this.split.connect(this.mBass, 3, 1);
            this.gNo = ctx.createGain();
            this.gBass = ctx.createGain();
            this.mNo.connect(this.gNo);
            this.mBass.connect(this.gBass);
            this.trim = ctx.createGain();
            this.gNo.connect(this.trim);
            this.gBass.connect(this.trim);
            this._route();

            // Modo bajo sin stems: corte de graves aproximado
            this.bassCut = ctx.createBiquadFilter();
            this.bassCut.type = 'lowshelf';
            this.bassCut.frequency.value = 140;
            this.bassCut.gain.value = 0;
            this.trim.connect(this.bassCut);

            // --- EQ isolator por bandas ---
            const low = lr4(ctx, 'lowpass', XOVER_LOW);
            const midHp = lr4(ctx, 'highpass', XOVER_LOW);
            const midLp = lr4(ctx, 'lowpass', XOVER_HIGH);
            const high = lr4(ctx, 'highpass', XOVER_HIGH);
            midHp.output.connect(midLp.input);

            this.gLow = ctx.createGain();
            this.gMid = ctx.createGain();
            this.gHi = ctx.createGain();
            this.eqSum = ctx.createGain();

            this.bassCut.connect(low.input);
            this.bassCut.connect(midHp.input);
            this.bassCut.connect(high.input);
            low.output.connect(this.gLow);
            midLp.output.connect(this.gMid);
            high.output.connect(this.gHi);
            this.gLow.connect(this.eqSum);
            this.gMid.connect(this.eqSum);
            this.gHi.connect(this.eqSum);

            // --- Filtro de color (un knob: izquierda LPF, derecha HPF) ---
            this.hpf = ctx.createBiquadFilter();
            this.hpf.type = 'highpass';
            this.hpf.frequency.value = 10;
            this.hpf.Q.value = 0.9;
            this.lpf = ctx.createBiquadFilter();
            this.lpf.type = 'lowpass';
            this.lpf.frequency.value = ctx.sampleRate / 2;
            this.lpf.Q.value = 0.9;
            this.eqSum.connect(this.hpf);
            this.hpf.connect(this.lpf);

            // --- Efectos de beat (insert; apagados pasa directo) ---
            this.fx = new BeatFx(engine);
            this.lpf.connect(this.fx.input);

            // --- Fader de canal y crossfader ---
            this.fader = ctx.createGain();
            this.xfade = ctx.createGain();
            this.fx.output.connect(this.fader);
            this.fader.connect(this.xfade);
            this.xfade.connect(engine.masterBus);

            // --- Envío a auriculares (pre-fader) ---
            this.cueSend = ctx.createGain();
            this.cueSend.gain.value = 0;
            this.fx.output.connect(this.cueSend);
            this.cueSend.connect(engine.cueBus);

            // --- Medidor (post-fader, pre-crossfader) ---
            this.meter = ctx.createAnalyser();
            this.meter.fftSize = 1024;
            this.meter.smoothingTimeConstant = 0.6;
            this.fader.connect(this.meter);

            // --- Efectos (post-crossfader): eco a tempo y envío de reverb ---
            this.echoSend = ctx.createGain();
            this.echoSend.gain.value = 0;
            this.echoDelay = ctx.createDelay(4.0);
            this.echoDelay.delayTime.value = 0.5;
            this.echoHp = ctx.createBiquadFilter();
            this.echoHp.type = 'highpass';
            this.echoHp.frequency.value = 280;
            this.echoLp = ctx.createBiquadFilter();
            this.echoLp.type = 'lowpass';
            this.echoLp.frequency.value = 5200;
            this.echoFb = ctx.createGain();
            this.echoFb.gain.value = 0.55;
            this.echoWet = ctx.createGain();
            this.echoWet.gain.value = 0.85;
            this.xfade.connect(this.echoSend);
            this.echoSend.connect(this.echoDelay);
            this.echoDelay.connect(this.echoHp);
            this.echoHp.connect(this.echoLp);
            this.echoLp.connect(this.echoFb);
            this.echoFb.connect(this.echoDelay);
            this.echoLp.connect(this.echoWet);
            this.echoWet.connect(engine.fxBus);
            this.revSend = ctx.createGain();
            this.revSend.gain.value = 0;
            this.xfade.connect(this.revSend);
            this.revSend.connect(engine.reverbIn);

            this._applyAll();
        }

        // ---- Ruteo de entrada ----
        // Con looper la señal llega siempre en 4 canales; sin looper, el split solo
        // se usa con archivos de stems (en mono el split dejaría un solo lado).
        _route() {
            this.declick.disconnect();
            this.declick.connect(this.looper || this.stems.on ? this.split : this.trim);
        }

        attachLooper() {
            const ctx = this.engine.ctx;
            const node = new AudioWorkletNode(ctx, 'dj-looper', {
                numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [4],
                channelCount: 2, channelCountMode: 'max', channelInterpretation: 'discrete',
                processorOptions: { seconds: LOOPER_SECONDS }
            });
            this.source.disconnect();
            this.source.connect(node);
            node.connect(this.declick);
            this.looper = node;
            this._route();
        }

        // Mensajes al looper ({type:'loop'|'exit'|'stop'|'reset', ...}); false si no hay looper
        loopCmd(msg) {
            if (!this.looper) return false;
            this.looper.port.postMessage(msg);
            return true;
        }

        // Archivo de stems cargado (4 canales) o tema común. gain compensa la normalización.
        setStems(on, gain) {
            this.stems = { on: !!on, gain: on ? (parseFloat(gain) || 1) : 1 };
            this.loopCmd({ type: 'reset' });
            this._route();
            this._applyBass();
            this.engine._emit('change', { deck: this.id, param: 'stems' });
        }

        // 'normal' | 'off' (sin el bajo original) | 'solo' (solo el bajo)
        setBass(mode) {
            this.state.bass = ['off', 'solo'].includes(mode) ? mode : 'normal';
            this._applyBass();
            this.engine._emit('change', { deck: this.id, param: 'bass' });
        }

        _applyBass() {
            const ctx = this.engine.ctx;
            const m = this.state.bass, s = this.stems;
            const g = s.on ? s.gain : 1;
            const keep = clamp(this.engine.state.bassLevel, 0, 1);
            smoothSet(this.gNo.gain, s.on && m === 'solo' ? 0 : g, ctx, 0.03);
            smoothSet(this.gBass.gain, s.on && m === 'off' ? g * keep : g, ctx, 0.03);
            // Sin stems no se puede separar el bajo del bombo: se recortan los graves
            const t = ctx.currentTime;
            if (!s.on && m === 'off') {
                this.bassCut.type = 'lowshelf';
                this.bassCut.frequency.setValueAtTime(140, t);
                smoothSet(this.bassCut.gain, -18 + 18 * keep, ctx, 0.03);
            } else if (!s.on && m === 'solo') {
                this.bassCut.type = 'lowpass';
                this.bassCut.frequency.setValueAtTime(240, t);
                this.bassCut.Q.setValueAtTime(0.7, t);
            } else {
                this.bassCut.type = 'lowshelf';
                smoothSet(this.bassCut.gain, 0, ctx, 0.03);
            }
        }

        // ---- Efectos ----
        // Eco: time en segundos (normalmente fracción de beat), feedback 0..0.9
        setEcho(on, { time, feedback } = {}) {
            const ctx = this.engine.ctx;
            const t = ctx.currentTime;
            if (time) {
                // Con el eco ya sonando se desliza el tiempo para no cortar la cola
                if (this.state.echo) this.echoDelay.delayTime.setTargetAtTime(clamp(time, 0.02, 3.9), t, 0.05);
                else { this.echoDelay.delayTime.cancelScheduledValues(t); this.echoDelay.delayTime.setValueAtTime(clamp(time, 0.02, 3.9), t); }
                this.state.echoTime = clamp(time, 0.02, 3.9);
            }
            if (feedback !== undefined) {
                smoothSet(this.echoFb.gain, clamp(feedback, 0, 0.9), ctx, 0.02);
                this.state.echoFb = clamp(feedback, 0, 0.9);
            }
            this.state.echo = !!on;
            smoothSet(this.echoSend.gain, on ? 1 : 0, ctx, 0.006);
            this.engine._emit('change', { deck: this.id, param: 'echo' });
        }

        // Efecto de beat: { type, on, beats, depth }; grid = { barT0, beatSec } (ver BeatFx)
        setFx(opts = {}, grid) {
            if (grid) this.fx.setGrid(grid);
            this.fx.set(opts);
            this.state.fx = Object.assign({}, this.fx.state);
            this.engine._emit('change', { deck: this.id, param: 'beatfx' });
        }
        // La grilla del deck para los efectos (tempo y dónde cae el 1); sin evento
        fxGrid(grid) { this.fx.setGrid(grid); }

        setReverb(on, amount = 0.7) {
            this.engine._ensureReverb();
            this.state.reverb = !!on;
            smoothSet(this.revSend.gain, on ? clamp(amount, 0, 1) : 0, this.engine.ctx, 0.03);
            this.engine._emit('change', { deck: this.id, param: 'reverb' });
        }

        // Salto sin click: fundido de 5 ms, salto, y vuelve el audio cuando el reproductor está listo
        declickSeek(fn) {
            const ctx = this.engine.ctx;
            if (!ctx || this.el.paused) { fn(); return; }
            const g = this.declick.gain;
            const t = ctx.currentTime;
            g.cancelScheduledValues(t);
            g.setValueAtTime(g.value, t);
            g.linearRampToValueAtTime(0, t + 0.005);
            clearTimeout(this._dcT);
            this._dcT = setTimeout(() => {
                fn();
                let done = false;
                const up = () => {
                    if (done) return;
                    done = true;
                    const t2 = ctx.currentTime;
                    g.cancelScheduledValues(t2);
                    g.setValueAtTime(0, t2);
                    g.linearRampToValueAtTime(1, t2 + 0.008);
                };
                this.el.addEventListener('seeked', () => setTimeout(up, 12), { once: true });
                setTimeout(up, 140);
            }, 6);
        }

        _applyAll() {
            const s = this.state;
            this.setTrim(s.trim);
            this.setEq('hi', s.hi); this.setEq('mid', s.mid); this.setEq('low', s.low);
            this.setFilter(s.filter);
            this.setFader(s.fader);
            this.setCue(s.cue);
            this.setPitch(s.pitch);
            this.setKeylock(s.keylock);
            this._applyBass();
        }

        setTrim(k) {
            this.state.trim = clamp(k, 0, 1);
            smoothSet(this.trim.gain, trimKnobToGain(this.state.trim), this.engine.ctx);
            this.engine._emit('change', { deck: this.id, param: 'trim' });
        }

        setEq(band, k) {
            this.state[band] = clamp(k, 0, 1);
            this._applyEqBand(band);
            this.engine._emit('change', { deck: this.id, param: band });
        }

        toggleKill(band, force) {
            const key = 'kill' + band.charAt(0).toUpperCase() + band.slice(1);
            this.state[key] = force === undefined ? !this.state[key] : !!force;
            this._applyEqBand(band);
            this.engine._emit('change', { deck: this.id, param: key });
            return this.state[key];
        }

        _applyEqBand(band) {
            const key = 'kill' + band.charAt(0).toUpperCase() + band.slice(1);
            const node = band === 'hi' ? this.gHi : band === 'mid' ? this.gMid : this.gLow;
            const g = this.state[key] ? 0 : eqKnobToGain(this.state[band]);
            smoothSet(node.gain, g, this.engine.ctx, 0.008);
        }

        // v: -1 (LPF cerrado) .. 0 (sin filtro) .. +1 (HPF cerrado)
        setFilter(v) {
            v = clamp(v, -1, 1);
            if (Math.abs(v) < 0.03) v = 0; // zona muerta central
            this.state.filter = v;
            const ctx = this.engine.ctx;
            const nyq = ctx.sampleRate / 2;
            if (v < 0) {
                const t = -v; // 0..1
                const f = nyq * Math.pow(FILTER_MIN_LPF / nyq, t);
                smoothSet(this.lpf.frequency, f, ctx, 0.02);
                smoothSet(this.hpf.frequency, 10, ctx, 0.02);
                smoothSet(this.lpf.Q, 0.9 + t * 3, ctx, 0.02);
            } else if (v > 0) {
                const f = 10 * Math.pow(FILTER_MAX_HPF / 10, v);
                smoothSet(this.hpf.frequency, f, ctx, 0.02);
                smoothSet(this.lpf.frequency, nyq, ctx, 0.02);
                smoothSet(this.hpf.Q, 0.9 + v * 3, ctx, 0.02);
            } else {
                smoothSet(this.lpf.frequency, nyq, ctx, 0.02);
                smoothSet(this.hpf.frequency, 10, ctx, 0.02);
                smoothSet(this.lpf.Q, 0.9, ctx, 0.02);
                smoothSet(this.hpf.Q, 0.9, ctx, 0.02);
            }
            this.engine._emit('change', { deck: this.id, param: 'filter' });
        }

        setFader(v) {
            this.state.fader = clamp(v, 0, 1);
            smoothSet(this.fader.gain, faderToGain(this.state.fader), this.engine.ctx);
            this.engine._emit('change', { deck: this.id, param: 'fader' });
        }

        setCue(on) {
            this.state.cue = !!on;
            smoothSet(this.cueSend.gain, this.state.cue ? 1 : 0, this.engine.ctx);
            this.engine._emit('change', { deck: this.id, param: 'cue' });
        }

        toggleCue() { this.setCue(!this.state.cue); return this.state.cue; }

        // pitch: -1..1 relativo al rango (±8 %, ±16 %, ±50 %)
        setPitch(p) {
            this.state.pitch = clamp(p, -1, 1);
            this.playAt(this.getRate());
            this.engine._emit('change', { deck: this.id, param: 'pitch' });
        }

        // Velocidad real del reproductor (tempo del deck más correcciones de SYNC, empujes
        // del jog, etc.). Con keylock, Chrome toca como 1 exacto toda velocidad a menos de
        // ~0,15 % de 1, y al entrar a su modo de estiramiento el audio salta ~20 ms. Así que:
        // si el tempo del deck está a menos de 0,3 % de 1, las correcciones usan el remuestreo
        // (velocidad exacta y sin saltos; el tono se corre apenas lo que dure la corrección);
        // si está más lejos, sigue el keylock y las correcciones no cruzan esa zona.
        playAt(rate) {
            const base = this.getRate();
            const near = Math.abs(base - 1) < KL_ZONE;
            if (this.state.keylock && !near) rate = base > 1 ? Math.max(rate, 1 + KL_ZONE) : Math.min(rate, 1 - KL_ZONE);
            this._setPreserve(this.state.keylock && !(near && rate !== 1));
            this.el.playbackRate = rate;
            return rate;
        }
        _setPreserve(on) {
            if (this.el.preservesPitch === on) return;
            this.el.preservesPitch = on;
            this.el.mozPreservesPitch = on;
            this.el.webkitPreservesPitch = on;
        }

        setPitchRange(pct) {
            this.state.pitchRange = pct;
            this.setPitch(this.state.pitch);
            this.engine._emit('change', { deck: this.id, param: 'pitchRange' });
        }

        getRate() {
            return 1 + this.state.pitch * (this.state.pitchRange / 100);
        }

        setRate(rate) {
            const range = this.state.pitchRange / 100;
            this.setPitch((rate - 1) / range);
        }

        setKeylock(on) {
            this.state.keylock = !!on;
            this.playAt(this.el.playbackRate || this.getRate());
            this.engine._emit('change', { deck: this.id, param: 'keylock' });
        }

        // Nivel pico 0..1 (para los vúmetros)
        getLevel() {
            return peakOf(this.meter, this._buf || (this._buf = new Float32Array(this.meter.fftSize)));
        }
    }

    function peakOf(analyser, buf) {
        analyser.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
            const a = Math.abs(buf[i]);
            if (a > peak) peak = a;
        }
        return peak;
    }

    // ---------------------------------------------------------------------
    // Motor
    // ---------------------------------------------------------------------
    class DJEngine {
        constructor() {
            this.ctx = null;
            this.decks = {};
            this.listeners = {};
            this.state = {
                crossfader: 0.5, xfaderCurve: 'smooth',
                master: 0.78, duck: 1,
                headphones: 0.8, cueMix: 0, // 0 = solo cue, 1 = solo master
                outputMode: 'stereo', limiter: true,
                bassMode: 'normal', bassLevel: 0  // nivel del bajo original en MODO BAJO
            };
            this.looperReady = false;
            this.recorder = null;
            this.recChunks = [];
            this.recStart = 0;
        }

        get ready() { return !!this.ctx; }
        get sampleRate() { return this.ctx ? this.ctx.sampleRate : 48000; }
        // Cuadro actual del contexto (el mismo reloj que usa el looper)
        frameNow() { return this.ctx ? Math.round(this.ctx.currentTime * this.ctx.sampleRate) : 0; }

        // Crea el contexto. Debe llamarse en respuesta a un gesto del usuario.
        init(mediaEls) {
            if (this.ctx) { this.resume(); return this; }
            const Ctx = window.AudioContext || window.webkitAudioContext;
            this.ctx = new Ctx({ latencyHint: 'interactive' });
            const ctx = this.ctx;

            this.masterBus = ctx.createGain();
            this.duck = ctx.createGain();
            this.master = ctx.createGain();
            this.limiter = ctx.createDynamicsCompressor();
            this.limiter.threshold.value = -1.5;
            this.limiter.knee.value = 0;
            this.limiter.ratio.value = 20;
            this.limiter.attack.value = 0.002;
            this.limiter.release.value = 0.12;
            this.masterOut = ctx.createGain();

            this.masterBus.connect(this.duck);
            this.duck.connect(this.master);
            this.master.connect(this.limiter);
            this.limiter.connect(this.masterOut);

            this.cueBus = ctx.createGain();

            // Bus de efectos (eco y reverb) directo al master: no pasa por los faders
            this.fxBus = ctx.createGain();
            this.fxBus.connect(this.masterBus);
            this.reverbIn = ctx.createGain();
            this.reverb = null;

            // Medidores master (estéreo)
            this.masterSplit = ctx.createChannelSplitter(2);
            this.meterL = ctx.createAnalyser();
            this.meterR = ctx.createAnalyser();
            this.meterL.fftSize = this.meterR.fftSize = 1024;
            this.masterOut.connect(this.masterSplit);
            this.masterSplit.connect(this.meterL, 0);
            this.masterSplit.connect(this.meterR, 1);
            this._bufL = new Float32Array(1024);
            this._bufR = new Float32Array(1024);

            // Espectro master para visualizadores
            this.spectrum = ctx.createAnalyser();
            this.spectrum.fftSize = 256;
            this.spectrum.smoothingTimeConstant = 0.75;
            this.masterOut.connect(this.spectrum);

            // Destino de grabación
            this.recDest = ctx.createMediaStreamDestination();
            this.masterOut.connect(this.recDest);

            // Mezcla de auriculares: cue ↔ master
            this.hpCue = ctx.createGain();
            this.hpMaster = ctx.createGain();
            this.hpSum = ctx.createGain();
            this.cueBus.connect(this.hpCue);
            this.masterOut.connect(this.hpMaster);
            this.hpCue.connect(this.hpSum);
            this.hpMaster.connect(this.hpSum);

            for (const [id, el] of Object.entries(mediaEls)) {
                if (el) this.decks[id] = new DeckChannel(this, id, el);
            }

            this._applyMaster();
            this._applyCrossfader();
            this._applyHeadphones();
            this.setOutputMode(this.state.outputMode);
            this._loadLooper();
            this._emit('ready', {});
            return this;
        }

        // El looper es un AudioWorklet (requiere localhost o https). Sin él, los loops
        // funcionan igual pero saltando con el reproductor.
        async _loadLooper() {
            if (!this.ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return;
            try {
                await this.ctx.audioWorklet.addModule('loop-worklet.js');
                Object.values(this.decks).forEach(d => d.attachLooper());
                this.looperReady = true;
                this._emit('change', { param: 'looper' });
            } catch (e) {
                console.warn('Looper no disponible (loops con salto del reproductor):', e);
            }
        }

        _ensureReverb() {
            if (this.reverb || !this.ctx) return;
            const ctx = this.ctx;
            // Respuesta al impulso sintética: ruido con caída exponencial (sala grande)
            const sr = ctx.sampleRate, n = Math.floor(sr * 2.6), pre = Math.floor(sr * 0.012);
            const ir = ctx.createBuffer(2, n, sr);
            for (let c = 0; c < 2; c++) {
                const d = ir.getChannelData(c);
                for (let i = pre; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - (i - pre) / (n - pre), 3.4);
            }
            const conv = ctx.createConvolver();
            conv.buffer = ir;
            const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220;
            const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7500;
            const wet = ctx.createGain(); wet.gain.value = 0.45;
            this.reverbIn.connect(conv); conv.connect(hp); hp.connect(lp); lp.connect(wet); wet.connect(this.fxBus);
            this.reverb = { conv, wet };
        }

        // ---- Modo bajo (todos los decks) ----
        setBassMode(mode) {
            this.state.bassMode = ['off', 'solo'].includes(mode) ? mode : 'normal';
            Object.values(this.decks).forEach(d => d.setBass(this.state.bassMode));
            this._emit('change', { param: 'bassMode' });
        }

        setBassLevel(v) {
            this.state.bassLevel = clamp(v, 0, 1);
            Object.values(this.decks).forEach(d => d._applyBass());
            this._emit('change', { param: 'bassLevel' });
        }

        resume() {
            if (this.ctx && this.ctx.state === 'suspended') return this.ctx.resume();
            return Promise.resolve();
        }

        deck(id) { return this.decks[id]; }

        // ---- Crossfader ----
        setCrossfader(x) {
            this.state.crossfader = clamp(x, 0, 1);
            this._applyCrossfader();
            this._emit('change', { param: 'crossfader' });
        }

        setCrossfaderCurve(name) {
            if (!XFADER_CURVES[name]) return;
            this.state.xfaderCurve = name;
            this._applyCrossfader();
            this._emit('change', { param: 'xfaderCurve' });
        }

        // Ganancias lineales de crossfader para cada deck [A, B]
        crossfaderGains() {
            return XFADER_CURVES[this.state.xfaderCurve](this.state.crossfader);
        }

        _applyCrossfader() {
            if (!this.ctx) return;
            const [a, b] = this.crossfaderGains();
            if (this.decks.A) smoothSet(this.decks.A.xfade.gain, a, this.ctx, 0.006);
            if (this.decks.B) smoothSet(this.decks.B.xfade.gain, b, this.ctx, 0.006);
        }

        // ---- Master ----
        setMaster(v) {
            this.state.master = clamp(v, 0, 1);
            this._applyMaster();
            this._emit('change', { param: 'master' });
        }

        // Atenuación del modo bajo (1 = sin atenuar)
        setDuck(g) {
            this.state.duck = clamp(g, 0, 1);
            if (this.ctx) smoothSet(this.duck.gain, this.state.duck, this.ctx, 0.05);
        }

        setLimiter(on) {
            this.state.limiter = !!on;
            if (!this.ctx) return;
            // Con el limitador apagado se deja el compresor transparente
            this.limiter.threshold.value = on ? -1.5 : 0;
            this.limiter.ratio.value = on ? 20 : 1;
            this._emit('change', { param: 'limiter' });
        }

        _applyMaster() {
            if (!this.ctx) return;
            smoothSet(this.master.gain, faderToGain(this.state.master) * 1.4, this.ctx);
        }

        // Reducción de ganancia del limitador en dB (negativo)
        limiterReduction() {
            return this.ctx ? this.limiter.reduction : 0;
        }

        masterLevels() {
            if (!this.ctx) return [0, 0];
            return [peakOf(this.meterL, this._bufL), peakOf(this.meterR, this._bufR)];
        }

        // Bandas de frecuencia normalizadas 0..1 (para el visualizador)
        getSpectrum(out) {
            if (!this.ctx) return null;
            const n = this.spectrum.frequencyBinCount;
            const buf = this._spec || (this._spec = new Uint8Array(n));
            this.spectrum.getByteFrequencyData(buf);
            if (!out) return buf;
            const step = n / out.length;
            for (let i = 0; i < out.length; i++) out[i] = buf[Math.floor(i * step)] / 255;
            return out;
        }

        // ---- Auriculares ----
        setHeadphones(v) {
            this.state.headphones = clamp(v, 0, 1);
            this._applyHeadphones();
            this._emit('change', { param: 'headphones' });
        }

        setCueMix(v) {
            this.state.cueMix = clamp(v, 0, 1);
            this._applyHeadphones();
            this._emit('change', { param: 'cueMix' });
        }

        _applyHeadphones() {
            if (!this.ctx) return;
            const m = this.state.cueMix;
            smoothSet(this.hpCue.gain, Math.cos(m * Math.PI / 2), this.ctx);
            smoothSet(this.hpMaster.gain, Math.sin(m * Math.PI / 2), this.ctx);
            smoothSet(this.hpSum.gain, faderToGain(this.state.headphones), this.ctx);
        }

        maxOutputChannels() {
            return this.ctx ? this.ctx.destination.maxChannelCount : 2;
        }

        // ---- Ruteo de salida ----
        setOutputMode(mode) {
            if (!this.ctx) { this.state.outputMode = mode; return; }
            if (mode === 'quad' && this.maxOutputChannels() < 4) mode = 'stereo';
            this.state.outputMode = mode;

            const ctx = this.ctx;
            const dest = ctx.destination;
            // Taps dedicados: se pueden desconectar sin tocar medidores ni grabación
            if (!this.outMasterTap) {
                this.outMasterTap = ctx.createGain();
                this.masterOut.connect(this.outMasterTap);
            }
            this.outMasterTap.disconnect();
            this.hpSum.disconnect();
            if (this.outMerger) this.outMerger.disconnect();

            const mono = node => {
                node.channelCount = 1;
                node.channelCountMode = 'explicit';
                node.channelInterpretation = 'speakers';
            };
            const stereo = node => {
                node.channelCount = 2;
                node.channelCountMode = 'max';
                node.channelInterpretation = 'speakers';
            };

            if (mode === 'quad') {
                dest.channelCount = 4;
                dest.channelCountMode = 'explicit';
                dest.channelInterpretation = 'discrete';
                stereo(this.outMasterTap);
                this.outMerger = ctx.createChannelMerger(4);
                const mSplit = ctx.createChannelSplitter(2);
                const hSplit = ctx.createChannelSplitter(2);
                this.outMasterTap.connect(mSplit);
                this.hpSum.connect(hSplit);
                mSplit.connect(this.outMerger, 0, 0);
                mSplit.connect(this.outMerger, 1, 1);
                hSplit.connect(this.outMerger, 0, 2);
                hSplit.connect(this.outMerger, 1, 3);
            } else if (mode === 'split') {
                dest.channelCount = 2;
                dest.channelCountMode = 'explicit';
                dest.channelInterpretation = 'discrete';
                // Master mono a la izquierda, cue mono a la derecha
                mono(this.outMasterTap);
                if (!this.hpMonoTap) { this.hpMonoTap = ctx.createGain(); mono(this.hpMonoTap); }
                this.hpMonoTap.disconnect();
                this.outMerger = ctx.createChannelMerger(2);
                this.hpSum.connect(this.hpMonoTap);
                this.outMasterTap.connect(this.outMerger, 0, 0);
                this.hpMonoTap.connect(this.outMerger, 0, 1);
            } else {
                dest.channelCount = 2;
                dest.channelCountMode = 'explicit';
                dest.channelInterpretation = 'speakers';
                stereo(this.outMasterTap);
                this.outMerger = ctx.createGain();
                this.outMasterTap.connect(this.outMerger);
            }
            this.outMerger.connect(dest);
            this._routePreview();
            this._emit('change', { param: 'outputMode' });
        }

        // Dispositivos de salida disponibles (requiere permiso en algunos navegadores)
        async listOutputDevices() {
            if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
            const all = await navigator.mediaDevices.enumerateDevices();
            return all.filter(d => d.kind === 'audiooutput');
        }

        canSelectDevice() {
            return !!(this.ctx && typeof this.ctx.setSinkId === 'function');
        }

        // ---- Preescucha de la biblioteca ----
        // Va a los auriculares (salida split o placa de 4 canales), después de la perilla de
        // auriculares y sin pasar por el master. Con salida estéreo no hay auriculares: va directo a
        // la placa (sin grabación ni medidores) y la biblioteca solo la deja sonar con los decks parados.
        previewAttach(el) {
            if (!this.ctx) return false;
            if (this.previewEl === el) return true;
            this.previewEl = el;
            el.volume = 1;
            this.previewSrc = this.ctx.createMediaElementSource(el);
            this.previewGain = this.ctx.createGain();
            this.previewGain.gain.value = 0.9;
            this.previewSrc.connect(this.previewGain);
            this._routePreview();
            return true;
        }
        previewRoute() {
            const m = this.state.outputMode;
            return m === 'split' || m === 'quad' ? 'cue' : 'master';
        }
        _routePreview() {
            if (!this.previewGain || !this.hpSum) return;
            this.previewGain.disconnect();
            if (this.previewRoute() === 'cue') this.previewGain.connect(this.hpSum);
            else if (this.outMasterTap) this.previewGain.connect(this.outMasterTap);
        }

        async setOutputDevice(deviceId) {
            if (!this.canSelectDevice()) throw new Error('El navegador no permite elegir la salida de audio.');
            await this.ctx.setSinkId(deviceId || '');
            // La nueva placa puede tener otra cantidad de canales
            this.setOutputMode(this.state.outputMode);
            this._emit('change', { param: 'device' });
        }

        // ---- Grabación del master ----
        get recording() { return !!(this.recorder && this.recorder.state === 'recording'); }

        startRecording() {
            if (!this.ctx || this.recording) return;
            const types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'];
            const mimeType = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
            this.recChunks = [];
            this.recorder = new MediaRecorder(this.recDest.stream, {
                mimeType, audioBitsPerSecond: 320000
            });
            this.recorder.ondataavailable = e => { if (e.data && e.data.size) this.recChunks.push(e.data); };
            this.recorder.start(1000);
            this.recStart = performance.now();
            this._emit('record', { recording: true });
        }

        // Devuelve una promesa con { blob, mimeType, seconds }
        stopRecording() {
            return new Promise(resolve => {
                if (!this.recording) return resolve(null);
                const seconds = (performance.now() - this.recStart) / 1000;
                const mimeType = this.recorder.mimeType;
                this.recorder.onstop = () => {
                    const blob = new Blob(this.recChunks, { type: mimeType || 'audio/webm' });
                    this.recChunks = [];
                    this._emit('record', { recording: false });
                    resolve({ blob, mimeType, seconds });
                };
                this.recorder.stop();
            });
        }

        recordingSeconds() {
            return this.recording ? (performance.now() - this.recStart) / 1000 : 0;
        }

        // ---- Eventos ----
        on(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
        _emit(name, data) { (this.listeners[name] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(e); } }); }
    }

    window.DJEngine = DJEngine;
    window.djEngine = new DJEngine();
})();
