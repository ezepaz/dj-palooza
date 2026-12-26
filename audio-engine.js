// =============================================================================
// DJ PALOOZA — Motor de audio (Web Audio API)
// -----------------------------------------------------------------------------
// Grafo por deck:
//   <audio> → trim → EQ isolator 3 bandas (LR4) → filtro HPF/LPF → fader canal
//          → crossfader → bus master → duck (modo bajo) → master → limitador
//   (post-EQ/filtro, pre-fader) → envío CUE → bus auriculares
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
                pitch: 0, pitchRange: 8, keylock: true
            };

            // El volumen del elemento queda fijo: todo se controla en el grafo
            mediaEl.volume = 1;
            mediaEl.preservesPitch = true;
            mediaEl.mozPreservesPitch = true;
            mediaEl.webkitPreservesPitch = true;

            this.source = ctx.createMediaElementSource(mediaEl);
            this.trim = ctx.createGain();
            this.source.connect(this.trim);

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

            this.trim.connect(low.input);
            this.trim.connect(midHp.input);
            this.trim.connect(high.input);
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

            // --- Fader de canal y crossfader ---
            this.fader = ctx.createGain();
            this.xfade = ctx.createGain();
            this.lpf.connect(this.fader);
            this.fader.connect(this.xfade);
            this.xfade.connect(engine.masterBus);

            // --- Envío a auriculares (pre-fader) ---
            this.cueSend = ctx.createGain();
            this.cueSend.gain.value = 0;
            this.lpf.connect(this.cueSend);
            this.cueSend.connect(engine.cueBus);

            // --- Medidor (post-fader, pre-crossfader) ---
            this.meter = ctx.createAnalyser();
            this.meter.fftSize = 1024;
            this.meter.smoothingTimeConstant = 0.6;
            this.fader.connect(this.meter);

            this._applyAll();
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
            this.el.playbackRate = this.getRate();
            this.engine._emit('change', { deck: this.id, param: 'pitch' });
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
            this.el.preservesPitch = this.state.keylock;
            this.el.mozPreservesPitch = this.state.keylock;
            this.el.webkitPreservesPitch = this.state.keylock;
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
                outputMode: 'stereo', limiter: true
            };
            this.recorder = null;
            this.recChunks = [];
            this.recStart = 0;
        }

        get ready() { return !!this.ctx; }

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
            this._emit('ready', {});
            return this;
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
