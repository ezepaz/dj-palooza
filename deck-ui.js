// =============================================================================
// DJ PALOOZA — Decks: formas de onda, beatgrid, SYNC, hot cues, loops, saltos y FX
// Usa el análisis de la biblioteca (library.py) y el motor (audio-engine.js).
//
// Loops sin cortes: con el looper (loop-worklet.js) el loop se repite desde la
// grabación del propio deck con precisión de muestra. El reproductor <audio>
// sigue "en sombra" (silenciado) la posición virtual del loop, así al salir el
// tema continúa exacto. Sin looper, o si la grabación no está completa (recién
// saltaste o pausaste), esa vuelta se hace saltando con el reproductor.
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const DECK_COLORS = { A: [236, 72, 153], B: [6, 182, 212] };
    const CUE_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899'];
    const SECTION_COLORS = { INTRO: '#64748b', GROOVE: '#22c55e', BREAK: '#3b82f6', SUBIDA: '#f59e0b', DROP: '#ef4444', OUTRO: '#64748b' };
    const ZOOMS = [4, 6, 8, 12, 16, 24, 32];
    const LOOP_BARS = [1, 2, 4, 8, 16, 32];
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const wrapHalf = x => x - Math.round(x); // a (-0.5, 0.5]

    // Looper
    const WL_BIAS = 0.015;      // s: la vuelta arranca apenas pasado el borde (margen del mapeo)
    const CONT_MARGIN = 0.006;  // s: margen sobre el punto desde el que la grabación es continua
    const EXIT_XF = 512;        // cuadros del fundido de salida (igual que el worklet)
    const LOOPER_MAX = 68;      // s: loops más largos usan el salto del reproductor

    let zoomIdx = Number(localStorage.getItem('dj_palooza_zoom') || 2);
    let quantize = localStorage.getItem('dj_palooza_quantize') !== '0';
    // SLIP: con un loop tuyo puesto el tema sigue corriendo "por abajo"; al salir vuelve ahí
    let slip = localStorage.getItem('dj_palooza_slip') === '1';
    let jumpBars = Number(localStorage.getItem('dj_palooza_jump') || 4);

    const analysisCache = new Map(); // libId -> { info, wf, wfRate }

    function makeDeck(id) {
        return {
            id, el: null, track: null, libId: null, info: null, wf: null, wfRate: 100,
            cues: [], cuePoint: 0, loop: null, loopIn: null, sync: false, nudge: 0, glide: null, slipPos: null,
            overview: null, loadToken: 0, errEma: 0, ui: {},
            // looper
            // contPos: posición del tema desde la que el deck sonó de corrido (null = desde ahora)
            // contFrame: además, no antes de este cuadro (después de salir de un loop)
            map: null, contPos: null, contFrame: 0, wl: null
        };
    }
    const D = { A: makeDeck('A'), B: makeDeck('B') };
    const other = id => (id === 'A' ? 'B' : 'A');
    const app = () => window.djApp || {};
    const sr = () => engine.sampleRate;

    // -------------------------------------------------------------------------
    // Posición (virtual si el loop sin cortes está sonando)
    // -------------------------------------------------------------------------
    function wlPos(d, f) {
        const wl = d.wl;
        if (!wl || f < wl.at) return null;
        return wl.p0 + (((f - wl.at) % wl.len) / sr()) * wl.r;
    }
    function pos(id) {
        const d = D[id];
        if (!d.el || !d.el.src) return 0;
        if (d.wl && engine.ready) {
            const v = wlPos(d, engine.frameNow());
            if (v !== null) return v;
        }
        return d.el.currentTime;
    }
    const isPlaying = id => !!(D[id].el && !D[id].el.paused && D[id].el.src);
    const hasTrack = id => !!(D[id].el && D[id].el.src);

    // -------------------------------------------------------------------------
    // Datos de tempo / grilla
    // -------------------------------------------------------------------------
    function libIdFor(track) {
        if (!track) return null;
        if (track.libraryId) return track.libraryId;
        const lib = window.djLibrary;
        if (track.youtubeId && lib && lib.get(track.youtubeId)) return track.youtubeId;
        return null;
    }

    function gridFor(track, deck) {
        const libId = libIdFor(track);
        const fromDeck = deck && deck.info && deck.libId === libId ? deck.info : null;
        const fromLib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
        const src = fromDeck || fromLib || {};
        const bpm = parseFloat(src.bpm) || parseFloat(track && (track.bpmExact || track.bpm)) || 120;
        const offset = src.gridOffset !== undefined && src.gridOffset !== null ? parseFloat(src.gridOffset) : 0;
        return { bpm, offset, beat: 60 / bpm, bar: 240 / bpm, analyzed: !!(fromDeck || (fromLib && fromLib.analyzed)) };
    }

    function barTimeFor(track, bar, deckId) {
        const g = gridFor(track, deckId ? D[deckId] : null);
        return Math.max(0, g.offset + (Math.max(1, bar) - 1) * g.bar);
    }

    function deckGrid(id) { return gridFor(D[id].track, D[id]); }
    function baseRate(id) {
        const ed = engine.ready && engine.deck(id);
        return ed ? ed.getRate() : (D[id].el ? D[id].el.playbackRate : 1);
    }
    function effectiveBpm(id) { return deckGrid(id).bpm * baseRate(id); }
    function beatPos(id, t) {
        const g = deckGrid(id);
        return ((t === undefined ? pos(id) : t) - g.offset) / g.beat;
    }
    // Compás actual (1 = primer compás del grid) y beat dentro del compás (0..3)
    function barInfo(id, t) {
        const b = beatPos(id, t);
        const bar = Math.floor(b / 4) + 1;
        return { bar, beat: Math.floor(b - (bar - 1) * 4), frac: b - Math.floor(b), beats: b };
    }
    function snapBeat(id, t, mode = 'round') {
        if (!quantize) return t;
        const g = deckGrid(id);
        const b = (t - g.offset) / g.beat;
        const n = mode === 'floor' ? Math.floor(b + 1e-3) : mode === 'ceil' ? Math.ceil(b - 1e-3) : Math.round(b);
        return Math.max(0, g.offset + n * g.beat);
    }

    // -------------------------------------------------------------------------
    // Análisis y forma de onda
    // -------------------------------------------------------------------------
    async function fetchAnalysis(libId) {
        const res = await fetch(`api/track/${encodeURIComponent(libId)}`);
        if (!res.ok) throw new Error('Tema no encontrado en la biblioteca');
        const info = await res.json();
        if (!info.analyzed) return { info, wf: null, wfRate: 100, pending: true };
        const wres = await fetch(`api/track/${encodeURIComponent(libId)}/waveform`);
        if (!wres.ok) return { info, wf: null, wfRate: 100, pending: true };
        const rate = parseFloat(wres.headers.get('X-Waveform-Rate')) || 100;
        const wf = new Uint8Array(await wres.arrayBuffer());
        return { info, wf, wfRate: rate };
    }

    async function loadAnalysis(d) {
        const token = ++d.loadToken;
        d.info = null; d.wf = null; d.overview = null; d.cues = [];
        if (!d.libId) { renderPads(d); return; }
        let data = analysisCache.get(d.libId);
        try {
            if (!data || data.pending) {
                data = await fetchAnalysis(d.libId);
                if (!data.pending) analysisCache.set(d.libId, data);
            }
        } catch (e) {
            console.warn('Análisis no disponible:', e.message);
            return;
        }
        if (token !== d.loadToken) return;
        d.info = data.info;
        d.cues = (data.info.cues || []).slice();
        d.wf = data.wf;
        d.wfRate = data.wfRate;
        buildOverview(d);
        renderPads(d);
        if (data.pending) {
            // El análisis está en cola: reintentar en unos segundos
            setTimeout(() => { if (token === d.loadToken) loadAnalysis(d); }, 6000);
        }
    }

    function onSourceLoaded(id) {
        const d = D[id];
        const track = app().deckTrack ? app().deckTrack(id) : null;
        const libId = libIdFor(track);
        d.track = track;
        resetLoop(d);
        if (libId !== d.libId || !d.info) {
            d.libId = libId;
            loadAnalysis(d);
        }
        d.cuePoint = track ? barTimeFor(track, parseInt(track.entryBar) || 1, id) : 0;
        d.playMs = 0;
        d.playLogged = false;
    }

    // Historial: el tema sonó en el master al menos 30 s (una vez por carga)
    const PLAY_LOG_MS = 30000;
    function playLogTick(id, dt) {
        const d = D[id];
        if (d.playLogged || !d.libId || !isPlaying(id) || d.cueHold || deckGain(id) < 0.3) return;
        d.playMs = (d.playMs || 0) + dt;
        if (d.playMs < PLAY_LOG_MS) return;
        d.playLogged = true;
        const libId = d.libId;
        fetch('api/history', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trackId: libId, deck: id, seconds: Math.round(d.playMs / 1000) }) })
            .then(r => (r.ok ? r.json() : null))
            .then(r => { if (r && window.djLibrary && window.djLibrary.notePlayed) window.djLibrary.notePlayed(libId, r); })
            .catch(() => { });
    }

    // La biblioteca se recargó (por ejemplo, cada tanto mientras se analizan temas): si el deck
    // tiene el mismo tema, no se tocan el loop (EXTENDER), el punto de CUE ni nada de lo que suena
    function refreshDeck(id) {
        const d = D[id];
        const track = app().deckTrack ? app().deckTrack(id) : null;
        if (track !== d.track || !hasTrack(id)) { onSourceLoaded(id); return; }
        const libId = libIdFor(track);
        if (libId !== d.libId || !d.info) { d.libId = libId; loadAnalysis(d); }
    }

    // -------------------------------------------------------------------------
    // Transporte
    // -------------------------------------------------------------------------
    function togglePlay(id) {
        const d = D[id];
        if (!hasTrack(id)) { flash(`Deck ${id} sin tema cargado`); return; }
        // CUE apretado + PLAY: al soltar el CUE sigue sonando
        if (d.cueHold) { d.cueHold.keep = true; updateButtons(); return; }
        setPlaying(id, d.el.paused);
    }

    function setPlaying(id, play) {
        const el = D[id].el;
        if (app().setDeckPlaying) app().setDeckPlaying(id, play);
        else if (play) el.play(); else el.pause();
    }

    // CUE como en las bandejas de cabina:
    // · sonando: vuelve al punto de CUE y pausa;
    // · parado en el punto de CUE: suena mientras lo tenés apretado y al soltar vuelve al punto
    //   (si mientras tanto apretás PLAY, sigue sonando);
    // · parado en otro lado: marca ahí el punto de CUE.
    const atCue = id => Math.abs(pos(id) - D[id].cuePoint) < 0.03;
    function cueDown(id) {
        const d = D[id];
        if (!hasTrack(id) || d.cueHold) return;
        if (!d.el.paused) {
            // primero se para: así el salto es inmediato y el próximo toque ya lo encuentra en el punto
            setPlaying(id, false);
            seek(id, d.cuePoint);
            return;
        }
        if (!atCue(id)) {
            d.cuePoint = snapBeat(id, pos(id));
            seek(id, d.cuePoint);
            return;
        }
        d.cueHold = { keep: false };
        setPlaying(id, true);
        updateButtons();
    }
    function cueUp(id) {
        const d = D[id], h = d.cueHold;
        if (!h) return;
        d.cueHold = null;
        if (!h.keep && hasTrack(id)) {
            setPlaying(id, false);
            seek(id, d.cuePoint);
        }
        updateButtons();
    }

    // Un toque de CUE sin «mantener» (atajos viejos y otros módulos)
    function cuePress(id) {
        const d = D[id];
        if (!hasTrack(id)) return;
        if (!d.el.paused) {
            seek(id, d.cuePoint);
            setPlaying(id, false);
        } else {
            d.cuePoint = snapBeat(id, pos(id));
            seek(id, d.cuePoint);
        }
    }

    // Salto del usuario (o de SYNC): corta el loop sin cortes si estaba sonando
    // Un salto con el deck sonando tarda en concretarse (fundido + búsqueda del navegador).
    // Con compensate, el destino se adelanta lo que tarda: así la fase cae justa.
    // El retardo se mide solo en cada salto y se recuerda.
    let seekLag = clamp(parseFloat(localStorage.getItem('dj_palooza_seek_lag')) || 0.04, 0, 0.15);
    function seek(id, t, { keepLoop = false, compensate = false } = {}) {
        const d = D[id];
        if (!hasTrack(id)) return;
        const dur = d.el.duration || (d.info && d.info.duration) || 0;
        const lim = v => clamp(v, 0, dur ? dur - 0.05 : v);
        if (d.wl) stopWorklet(d, false);
        if (d.loop && !keepLoop && (lim(t) < d.loop.start - 0.01 || lim(t) > d.loop.end + 0.01)) d.loop = null;
        const ed = engine.ready && engine.deck(id);
        const playing = isPlaying(id);
        const tCall = performance.now();
        const apply = () => {
            let target = t;
            if (compensate && playing) target += ((performance.now() - tCall) / 1000 + seekLag) * d.el.playbackRate;
            target = lim(target);
            d.el.currentTime = target;
            if (compensate && playing) measureSeek(d, target);
        };
        if (ed && playing) ed.declickSeek(apply);
        else apply();
    }
    function measureSeek(d, target) {
        const tag = d.seekTag = (d.seekTag || 0) + 1;
        const tS = performance.now(), r0 = d.el.playbackRate;
        let tries = 0;
        const check = () => {
            if (d.seekTag !== tag || d.el.paused || d.wl || d.nudge) return;
            if (d.el.seeking) { if (++tries < 4) setTimeout(check, 80); return; }
            if (Math.abs(d.el.playbackRate - r0) > 0.002) return; // la velocidad cambió: no se mide
            const lag = (performance.now() - tS) / 1000 - (d.el.currentTime - target) / r0;
            if (lag < -0.02 || lag > 0.3) return;
            seekLag = clamp(seekLag * 0.7 + lag * 0.3, 0, 0.15);
            try { localStorage.setItem('dj_palooza_seek_lag', seekLag.toFixed(4)); } catch (e) { }
        };
        setTimeout(check, 140);
    }

    // Salto de N compases manteniendo la fase (con loop activo, mueve el loop)
    function beatJump(id, bars) {
        const d = D[id];
        if (!hasTrack(id)) return;
        const g = deckGrid(id);
        const dt = bars * g.bar;
        if (d.loop) {
            const L = d.loop;
            d.loop = { start: Math.max(0, L.start + dt), end: Math.max(g.bar / 4, L.end + dt), bars: L.bars, phrase: L.phrase };
        }
        seek(id, pos(id) + dt, { keepLoop: true, compensate: true });
        updateButtons();
    }

    // ---- SYNC ----
    function matchTempo(slave, master) {
        const ms = D[master], sl = D[slave];
        if (!ms.track || !sl.track || !engine.ready) return false;
        const target = effectiveBpm(master) / deckGrid(slave).bpm;
        const need = Math.abs(target - 1) * 100;
        const ed = engine.deck(slave);
        if (need > 50) { flash('Diferencia de tempo demasiado grande para sincronizar'); return false; }
        if (need > ed.state.pitchRange) ed.setPitchRange(need <= 16 ? 16 : 50);
        ed.setRate(target);
        return true;
    }

    // Lleva el deck esclavo a la misma fase de beat (o de compás) que el maestro
    function alignPhase(slave, master, bars = false) {
        if (!hasTrack(slave) || !hasTrack(master)) return;
        const unit = bars ? 4 : 1;
        const pm = beatPos(master) / unit;
        const ps = beatPos(slave) / unit;
        const diff = wrapHalf(pm - ps) * unit; // en beats
        seek(slave, pos(slave) + diff * deckGrid(slave).beat, { keepLoop: true, compensate: true });
    }

    function toggleSync(id) {
        const d = D[id];
        d.sync = !d.sync;
        if (d.sync) {
            cancelGlide(id);
            if (!matchTempo(id, other(id))) { d.sync = false; }
            else if (isPlaying(other(id)) && isPlaying(id)) {
                // Desfasajes chicos se corrigen con la velocidad, sin saltos
                const errBeats = wrapHalf(beatPos(other(id)) - beatPos(id));
                if (Math.abs(errBeats * deckGrid(id).beat / baseRate(id)) > 0.05) alignPhase(id, other(id));
                d.errEma = 0;
            }
        } else {
            restoreRate(id);
        }
        updateButtons();
    }

    function restoreRate(id) {
        const d = D[id];
        if (d.el && !d.wl && engine.ready) engine.deck(id).playAt(baseRate(id));
    }

    // Corrección continua de fase mientras SYNC está activo (o durante el piloto automático)
    function followTick(id) {
        const d = D[id], m = other(id);
        if (!d.sync || d.nudge || d.wl || !isPlaying(id) || !isPlaying(m) || !D[m].track || d.el.seeking) return;
        // Tempo: seguir al maestro si cambia su pitch
        const target = effectiveBpm(m) / deckGrid(id).bpm;
        if (Math.abs(target - baseRate(id)) > 0.0004) matchTempo(id, m);
        // Fase
        const errBeats = wrapHalf(beatPos(m) - beatPos(id));
        const errSec = errBeats * deckGrid(id).beat / baseRate(id);
        d.errEma = d.errEma * 0.8 + errSec * 0.2;
        if (Math.abs(errSec) > 0.12) {
            alignPhase(id, m);
            d.errEma = 0;
            return;
        }
        const e = d.errEma;
        // Mientras el deck casi no se escucha (entrando en una mezcla) corrige más rápido
        const quiet = deckGain(id) < 0.15;
        const lim = quiet ? 0.1 : 0.025;
        const corr = Math.abs(e) < 0.0015 ? 0 : clamp(e * (quiet ? 2.5 : 1.2), -lim, lim);
        const rate = baseRate(id) * (1 + corr);
        if (Math.abs(d.el.playbackRate - rate) > 0.0002) engine.deck(id).playAt(rate);
    }

    // Ganancia con la que se escucha el deck en el master (crossfader × fader)
    function deckGain(id) {
        if (!engine.ready) return 1;
        const ed = engine.deck(id);
        return engine.crossfaderGains()[id === 'A' ? 0 : 1] * (ed ? ed.state.fader : 1);
    }

    // Vuelta gradual al tempo original del tema (después de una mezcla sincronizada)
    function glideToNative(id, seconds) {
        cancelGlide(id);
        const ed = engine.ready && engine.deck(id);
        if (!ed) return;
        const from = ed.getRate();
        if (Math.abs(from - 1) < 0.0005) return;
        const t0 = performance.now();
        D[id].glide = setInterval(() => {
            const k = clamp((performance.now() - t0) / (seconds * 1000), 0, 1);
            ed.setRate(from + (1 - from) * k);
            if (k >= 1) cancelGlide(id);
        }, 120);
    }
    function cancelGlide(id) {
        if (D[id].glide) { clearInterval(D[id].glide); D[id].glide = null; }
    }

    // ---- Nudge / jog (pitch bend momentáneo) ----
    function nudgeStart(id, dir, amount = 0.04) {
        const d = D[id];
        if (!d.el) return;
        if (d.wl) stopWorklet(d, true);
        d.nudge = dir;
        if (engine.ready) engine.deck(id).playAt(baseRate(id) * (1 + amount * dir));
        if (!isPlaying(id)) seek(id, pos(id) + dir * 0.01, { keepLoop: true }); // parado: micro-desplazamiento
    }
    function nudgeEnd(id) {
        const d = D[id];
        if (!d.nudge) return;
        d.nudge = 0;
        restoreRate(id);
    }

    // ---- Hot cues ----
    function hotCue(id, slot, erase) {
        const d = D[id];
        if (!hasTrack(id)) return;
        const existing = d.cues.find(c => c.slot === slot);
        if (erase) {
            if (!existing) return;
            d.cues = d.cues.filter(c => c.slot !== slot);
        } else if (existing) {
            seek(id, existing.time);
            return;
        } else {
            d.cues.push({ slot, time: snapBeat(id, pos(id)), color: CUE_COLORS[slot] });
        }
        renderPads(d);
        saveCues(d);
    }

    function saveCues(d) {
        if (!d.libId) return;
        fetch(`api/track/${encodeURIComponent(d.libId)}/cues`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cues: d.cues })
        }).then(() => {
            const cached = analysisCache.get(d.libId);
            if (cached && cached.info) cached.info.cues = d.cues.slice();
        }).catch(() => flash('No se pudieron guardar los hot cues'));
    }

    // -------------------------------------------------------------------------
    // Loops
    // -------------------------------------------------------------------------
    function setLoop(id, start, end, bars, extra = {}) {
        const d = D[id];
        if (d.wl) requestExit(d, false);
        d.loop = Object.assign({ start, end, bars }, extra);
        d.lastLoop = { start, end, bars };
        updateButtons();
        return d.loop;
    }

    // RELOOP: vuelve a activar el último loop (salta a su principio, en la misma fase de beat)
    function reloop(id) {
        const d = D[id];
        if (!hasTrack(id)) return;
        const L = d.lastLoop;
        if (!L) { flash(`Deck ${id}: todavía no hiciste un loop en este tema`); return; }
        const p = pos(id);
        setLoop(id, L.start, L.end, L.bars);
        if (p < L.start - 0.01 || p > L.end + 0.01) {
            const g = deckGrid(id);
            let fr = ((p - g.offset) / g.beat) % 1;
            if (fr < 0) fr += 1;
            seek(id, L.start + (fr * g.beat) % (L.end - L.start), { keepLoop: true, compensate: true });
        }
    }

    function loopBars(id, bars) {
        const d = D[id];
        if (!hasTrack(id)) return;
        if (d.loop && d.loop.bars === bars && !d.loop.phrase) { loopExit(id); return; }
        const g = deckGrid(id);
        const start = d.loop ? d.loop.start : snapBeat(id, pos(id), 'floor');
        setLoop(id, start, start + bars * g.bar, bars);
    }

    // Loop de la frase actual (bloque de N compases sobre el grid): lo usa EXTENDER
    function phraseLoop(id, bars = 16) {
        if (!hasTrack(id)) return null;
        const g = deckGrid(id);
        const barIdx = Math.max(0, Math.floor((pos(id) - g.offset) / g.bar + 1e-6));
        const startBar = Math.floor(barIdx / bars) * bars;
        const start = g.offset + startBar * g.bar;
        return setLoop(id, start, start + bars * g.bar, bars, { phrase: true });
    }

    function loopInPress(id) {
        if (!hasTrack(id)) return;
        D[id].loopIn = snapBeat(id, pos(id));
        flash(`Deck ${id}: LOOP IN marcado`);
        updateButtons();
    }
    function loopOutPress(id) {
        const d = D[id];
        if (!hasTrack(id) || d.loopIn === null) return;
        const g = deckGrid(id);
        const end = snapBeat(id, pos(id));
        if (end - d.loopIn < g.beat / 4) { flash('El LOOP OUT tiene que ir después del IN'); return; }
        setLoop(id, d.loopIn, end, Math.round(((end - d.loopIn) / g.bar) * 100) / 100);
        d.loopIn = null;
    }

    function loopExit(id, atBoundary = false) {
        const d = D[id];
        if (d.wl) requestExit(d, atBoundary);
        else d.loop = null;
        updateButtons();
    }

    // ---- SLIP (solo para los loops que hacés vos: botones y controlador; el piloto no lo usa)
    // Arranca la posición "de abajo" si un loop tuyo empezó recién
    function slipStart(id, p0) {
        const d = D[id];
        if (slip && d.loop && d.slipPos === null) d.slipPos = p0;
    }
    // Sale del loop y salta a donde estaría el tema si hubiera seguido sonando
    function slipExit(id) {
        const d = D[id];
        const target = d.slipPos;
        d.slipPos = null;
        if (d.wl) stopWorklet(d, false);
        d.loop = null;
        seek(id, target, { compensate: true });
        updateButtons();
    }
    function slipTick(id, dt) {
        const d = D[id];
        if (d.slipPos === null) return;
        if (!d.loop) { d.slipPos = null; return; }
        if (isPlaying(id) && !d.cueHold) d.slipPos += (dt / 1000) * (baseRate(id) || 1);
    }
    // Botón de loop de N compases (pantalla y controlador): prende, o apaga si es el mismo
    function loopButton(id, bars) {
        const d = D[id];
        if (!hasTrack(id)) return;
        if (d.loop && d.loop.bars === bars && !d.loop.phrase && d.slipPos !== null) { slipExit(id); return; }
        const p0 = pos(id);
        loopBars(id, bars);
        slipStart(id, p0);
    }
    // EXIT / RELOOP (pantalla y controlador)
    function exitButton(id) {
        const d = D[id];
        if (d.loop) { if (d.slipPos !== null) slipExit(id); else loopExit(id); return; }
        const p0 = pos(id);
        reloop(id);
        slipStart(id, p0);
    }
    function setSlip(on) {
        slip = !!on;
        localStorage.setItem('dj_palooza_slip', slip ? '1' : '0');
        if (!slip) ['A', 'B'].forEach(id => { D[id].slipPos = null; });
        updateButtons();
    }

    function loopResize(id, factor) {
        const d = D[id];
        if (!d.loop) return;
        const bars = clamp(d.loop.bars * factor, 0.25, 64);
        setLoop(id, d.loop.start, d.loop.start + bars * deckGrid(id).bar, bars);
    }

    function resetLoop(d) {
        if (d.wl && engine.ready) engine.deck(d.id).loopCmd({ type: 'reset' });
        d.wl = null; d.loop = null; d.loopIn = null; d.map = null; d.lastLoop = null; d.cueHold = null; d.slipPos = null;
        d.contPos = null; d.contFrame = 0;
    }

    // Discontinuidad (salto, pausa, cambio de tempo): la grabación vale desde resumePos.
    // Se guarda como posición del tema y se pasa a cuadros con el mapeo del momento,
    // así el control no depende del reloj inestable justo después de un salto.
    function markDisc(d, resumePos) {
        d.contPos = resumePos === undefined ? null : resumePos;
        d.contFrame = 0;
    }

    // Arma la vuelta sin cortes cuando falta poco para el final del loop
    function armWorklet(d) {
        const L = d.loop;
        if (!L || d.wl || !engine.looperReady || !isPlaying(d.id) || !d.map || d.el.seeking || d.nudge) return;
        const SR = sr(), f = engine.frameNow(), r = d.map.r;
        const lenT = L.end - L.start;
        if (lenT <= 0 || lenT / r > LOOPER_MAX) return;
        const len = Math.round((lenT / r) * SR);
        const at = Math.round(d.map.f + ((L.end - d.map.p) / r + WL_BIAS) * SR);
        const lead = at - f;
        if (lead > 0.9 * SR || lead < 0.035 * SR) return;
        const from = at - len;
        const contF = Math.max(d.contFrame || 0, Math.round(d.map.f + ((d.contPos - d.map.p) / r + CONT_MARGIN) * SR));
        if (from < contF) return; // la grabación de esta vuelta no está completa
        const p0 = d.map.p + ((from - d.map.f) / SR) * r;
        d.wl = { from, len, at, r, p0, loopRef: L, exitAt: null, exitSent: false, exitNow: false, err: 1, seekHold: 0 };
        engine.deck(d.id).loopCmd({ type: 'loop', from, len, at });
    }

    // Vuelta del loop saltando con el reproductor (sin looper o sin grabación completa).
    // El salto se adelanta lo que tarda en concretarse (así la vuelta cae en fase) y aterriza
    // un poquito antes del inicio del loop: la grabación de la pasada siguiente queda
    // completa y desde ahí las vueltas son sin cortes.
    const LOOP_PREROLL = 0.05; // s
    function seekLoopTick(d) {
        const L = d.loop;
        if (!L || d.wl || !isPlaying(d.id) || d.el.seeking) return;
        const t = d.el.currentTime, r = d.el.playbackRate || 1;
        const len = L.end - L.start;
        if (len <= 0) return;
        const early = Math.min(len * 0.5, LOOP_PREROLL + seekLag * r);
        if (t < L.end - early) return;
        if (t > L.end + 0.1) { seek(d.id, L.start + ((t - L.end) % len), { keepLoop: true }); return; }
        seek(d.id, t - len, { keepLoop: true, compensate: true });
    }

    // El reproductor sigue (silenciado) la posición virtual del loop
    function shadowTick(d) {
        const wl = d.wl;
        const SR = sr(), f = engine.frameNow(), el = d.el;
        if (f < wl.at) return;
        const ed = engine.deck(d.id);
        // Si cambia el tempo del deck (pitch, SYNC), el loop grabado ya no sirve
        if (Math.abs(ed.getRate() - wl.r) > 0.0002) { stopWorklet(d, true); return; }
        let target;
        if (wl.exitAt !== null && f >= wl.exitAt - wl.len) target = wl.p0 + ((f - (wl.exitAt - wl.len)) / SR) * wl.r;
        else target = wl.p0 + (((f - wl.at) % wl.len) / SR) * wl.r;
        const now = performance.now();
        if (!el.seeking && now >= wl.seekHold) {
            const err = el.currentTime - target;
            if (Math.abs(err) > 0.2) {
                el.currentTime = target + 0.07 * wl.r; // compensa la demora del salto
                wl.seekHold = now + 220;
                wl.err = 1;
            } else {
                wl.err = err;
                const rate = wl.r * (1 - clamp(err * 4, -0.06, 0.06));
                if (Math.abs(el.playbackRate - rate) > 0.0001) ed.playAt(rate);
            }
        }
        // Salida inmediata pedida: se hace apenas el reproductor está alineado
        if (wl.exitNow && (Math.abs(wl.err) < 0.012 || now > wl.exitDeadline)) {
            const at = f + Math.round(0.03 * SR);
            ed.loopCmd({ type: 'exit', at });
            finishExit(d, at);
            return;
        }
        // Salida en el borde del loop
        if (wl.exitAt !== null && !wl.exitSent && f >= wl.exitAt - 0.09 * SR) {
            if (Math.abs(wl.err) < 0.015) {
                ed.loopCmd({ type: 'exit', at: wl.exitAt });
                wl.exitSent = true;
            } else {
                wl.exitAt += wl.len; // todavía no está alineado: una vuelta más
            }
        }
        if (wl.exitSent && f >= wl.exitAt + EXIT_XF) finishExit(d, wl.exitAt);
    }

    function finishExit(d, atFrame) {
        const wl = d.wl;
        d.wl = null;
        if (!wl || d.loop === wl.loopRef) d.loop = null; // un loop nuevo armado mientras tanto se conserva
        if (wl && d.el && !d.sync && engine.ready) engine.deck(d.id).playAt(wl.r);
        d.map = null;
        d.contPos = null;
        d.contFrame = Math.round(atFrame + EXIT_XF + CONT_MARGIN * sr());
        updateButtons();
    }

    // Pedido de salida del loop: inmediato o al terminar la vuelta en curso
    function requestExit(d, atBoundary) {
        const wl = d.wl;
        if (!wl) { d.loop = null; return; }
        const f = engine.frameNow(), SR = sr();
        if (f < wl.at) {
            engine.deck(d.id).loopCmd({ type: 'stop' });
            d.wl = null;
            d.loop = null;
            return;
        }
        if (atBoundary) {
            const k = Math.ceil((f + 1.0 * SR - wl.at) / wl.len);
            wl.exitAt = wl.at + Math.max(1, k) * wl.len;
        } else {
            wl.exitNow = true;
            wl.exitDeadline = performance.now() + 1500;
        }
    }

    // Corta el loop sin cortes ya (pausa, salto, cambio de tempo). keepVirtual: el
    // reproductor queda en la posición que se estaba escuchando.
    function stopWorklet(d, keepVirtual) {
        const wl = d.wl;
        if (!wl) return;
        const v = wlPos(d, engine.frameNow());
        engine.deck(d.id).loopCmd({ type: 'stop' });
        d.wl = null;
        if (!d.sync && !d.nudge && engine.ready) engine.deck(d.id).playAt(wl.r);
        if (keepVirtual && v !== null) d.el.currentTime = v;
        markDisc(d, v);
    }

    // Seguimiento del reloj del reproductor y de la continuidad de la grabación
    function looperTick(d) {
        const el = d.el;
        if (!el || !el.src || !engine.ready) return;
        if (d.wl) { shadowTick(d); if (d.wl) return; }
        if (el.paused || el.seeking || el.readyState < 3) return;
        const f = engine.frameNow(), p = el.currentTime, r = el.playbackRate;
        if (d.map && Math.abs(r - d.map.r) > 0.0001) markDisc(d, p);
        d.map = { f, p, r };
        if (d.contPos === null) d.contPos = p;
        armWorklet(d);
        if (!d.wl) seekLoopTick(d);
    }

    // -------------------------------------------------------------------------
    // Efectos por deck (eco a tempo, reverb)
    // -------------------------------------------------------------------------
    function beatSeconds(id) { return 60 / (effectiveBpm(id) || 120); }
    function toggleEcho(id, on, div = 0.5) {
        const ed = engine.ready && engine.deck(id);
        if (!ed) return false;
        const want = on === undefined ? !ed.state.echo : !!on;
        ed.setEcho(want, { time: beatSeconds(id) * div, feedback: 0.55 });
        updateButtons();
        return want;
    }
    function toggleReverb(id, on) {
        const ed = engine.ready && engine.deck(id);
        if (!ed) return false;
        const want = on === undefined ? !ed.state.reverb : !!on;
        ed.setReverb(want, 0.75);
        updateButtons();
        return want;
    }
    // Eco de salida: el deck se va con su propio eco a tempo (lo usa el piloto)
    function echoOut(id, { beats = 1, fadeBeats = 1, feedback = 0.62 } = {}) {
        const ed = engine.ready && engine.deck(id);
        if (!ed) return;
        ed.setEcho(true, { time: beatSeconds(id) * beats, feedback });
        const ms = beatSeconds(id) * fadeBeats * 1000;
        setTimeout(() => { if (ed.state.echo) ed.setEcho(false); }, ms + 30);
    }

    // -------------------------------------------------------------------------
    // Efectos de beat por deck (el sonido lo hace el motor: BeatFx en audio-engine.js)
    // -------------------------------------------------------------------------
    const FX_LIST = [
        { type: 'flanger', name: 'FLANGER', beats: [1, 2, 4, 8, 16, 32], def: 16, tip: 'Barrido metálico a tempo: una vuelta cada N beats' },
        { type: 'phaser', name: 'PHASER', beats: [1, 2, 4, 8, 16, 32], def: 8, tip: 'Barrido de fase a tempo: una vuelta cada N beats' },
        { type: 'trans', name: 'TRANS', beats: [0.125, 0.25, 0.5, 1, 2], def: 0.5, tip: 'Corta el sonido a tempo: un corte cada N beats' },
        { type: 'roll', name: 'ROLL', beats: [0.0625, 0.125, 0.25, 0.5, 1, 2, 4], def: 0.5, tip: 'Repite el pedazo de N beats que está sonando. El tema sigue corriendo abajo: al soltar vuelve donde iba' },
        { type: 'pingpong', name: 'PING-PONG', beats: [0.25, 0.5, 0.75, 1, 2], def: 0.75, tip: 'Eco a tempo que va de un lado al otro. Al apagarlo, la cola se apaga sola' },
        { type: 'crush', name: 'CRUSH', beats: null, def: 1, tip: 'Ensucia el sonido (menos bits): más perilla, más sucio' }
    ];
    const fxDef = type => FX_LIST.find(f => f.type === type) || FX_LIST[0];
    const FX_KEY = 'dj_palooza_fx';
    const fxSel = (() => {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(FX_KEY) || 'null'); } catch (e) { }
        const mk = () => ({ type: 'flanger', depth: 0.7, beats: Object.fromEntries(FX_LIST.map(f => [f.type, f.def])) });
        const out = { A: mk(), B: mk() };
        ['A', 'B'].forEach(id => {
            const v = saved && saved[id];
            if (!v) return;
            if (FX_LIST.some(f => f.type === v.type)) out[id].type = v.type;
            if (v.depth >= 0 && v.depth <= 1) out[id].depth = v.depth;
            if (v.beats) FX_LIST.forEach(f => { if (f.beats && f.beats.includes(v.beats[f.type])) out[id].beats[f.type] = v.beats[f.type]; });
        });
        return out;
    })();
    const fxPushed = { A: false, B: false };
    const saveFx = () => localStorage.setItem(FX_KEY, JSON.stringify(fxSel));
    const fxBeatsLabel = b => (b === 0.75 ? '3/4' : b < 1 ? '1/' + Math.round(1 / b) : String(b));
    // Grilla del deck para el motor: dónde cayó el último 1 (tiempo del contexto) y el beat con el pitch
    function fxGrid(id) {
        const g = deckGrid(id), r = baseRate(id) || 1;
        const beatSec = g.beat / r;
        const bp = beatPos(id);
        return { barT0: engine.ctx.currentTime - (bp - Math.floor(bp / 4) * 4) * beatSec, beatSec };
    }
    function fxOn(id) {
        const ed = engine.ready && engine.deck(id);
        return !!(ed && ed.state.fx && ed.state.fx.on);
    }
    // Estado del efecto del deck: { type, beats, depth, on }
    function fxState(id) {
        const sel = fxSel[id];
        return { type: sel.type, beats: sel.beats[sel.type], depth: sel.depth, on: fxOn(id) };
    }
    // Cambia el efecto del deck: { type, on, beats, depth } (lo que no se pasa queda como está)
    function setFx(id, opts = {}) {
        const sel = fxSel[id];
        if (opts.type && FX_LIST.some(f => f.type === opts.type)) sel.type = opts.type;
        const list = fxDef(sel.type).beats;
        if (opts.beats > 0 && list && list.includes(opts.beats)) sel.beats[sel.type] = opts.beats;
        if (opts.depth !== undefined && isFinite(opts.depth)) sel.depth = clamp(+opts.depth, 0, 1);
        saveFx();
        const ed = engine.ready && engine.deck(id);
        if (ed) {
            ed.setFx({ type: sel.type, beats: sel.beats[sel.type], depth: sel.depth, on: opts.on }, fxGrid(id));
            fxPushed[id] = true;
        }
        updateFxUi(id);
        return fxState(id);
    }
    function fxStep(id, dir) {
        const st = fxState(id), list = fxDef(st.type).beats;
        if (!list) return;
        const i = clamp(list.indexOf(st.beats) + dir, 0, list.length - 1);
        setFx(id, { beats: list[i] });
    }
    function fxNextType(id) {
        const i = FX_LIST.findIndex(f => f.type === fxSel[id].type);
        setFx(id, { type: FX_LIST[(i + 1) % FX_LIST.length].type });
    }
    // Cada tanto: la elección guardada llega al motor, y con el efecto puesto sigue al tempo
    function fxTick() {
        if (!engine.ready) return;
        ['A', 'B'].forEach(id => {
            const ed = engine.deck(id);
            if (!ed) return;
            if (!fxPushed[id]) { setFx(id, {}); return; }
            ed.fxGrid(fxGrid(id));
        });
    }
    function fxUnitHtml(id) {
        const opts = FX_LIST.map(f => `<option value="${f.type}">${f.name}</option>`).join('');
        return `<div class="dk-fxu" data-deck="${id}">
                    <span class="dk-fxu-tag">FX ${id}</span>
                    <select class="dk-fxu-type" title="Efecto del deck ${id}" data-midi-id="${id}.fx.beat.type">${opts}</select>
                    <button type="button" class="mx-btn dk-fxu-dn" title="División más corta" data-midi-id="${id}.fx.beat.dn">‹</button>
                    <span class="dk-fxu-beats" title="División en beats">1</span>
                    <button type="button" class="mx-btn dk-fxu-up" title="División más larga" data-midi-id="${id}.fx.beat.up">›</button>
                    <input type="range" class="dk-fxu-depth" min="0" max="100" step="1" title="Cantidad de efecto (0 = nada)" data-midi-id="${id}.fx.beat.depth">
                    <button type="button" class="mx-btn dk-fxu-on" title="Prender/apagar. Mantenelo apretado: suena solo mientras lo tenés" data-midi-id="${id}.fx.beat.on">ON</button>
                </div>`;
    }
    function bindFxUnit(box) {
        const id = box.dataset.deck;
        const typeSel = box.querySelector('.dk-fxu-type');
        const depth = box.querySelector('.dk-fxu-depth');
        const onBtn = box.querySelector('.dk-fxu-on');
        typeSel.addEventListener('change', () => { setFx(id, { type: typeSel.value }); typeSel.blur(); });
        box.querySelector('.dk-fxu-dn').addEventListener('click', () => fxStep(id, -1));
        box.querySelector('.dk-fxu-up').addEventListener('click', () => fxStep(id, 1));
        depth.addEventListener('input', () => setFx(id, { depth: depth.value / 100 }));
        // Toque = queda prendido (o se apaga); mantenido = suena mientras lo tenés
        let pressAt = 0, wasOn = false;
        const down = () => { wasOn = fxOn(id); pressAt = performance.now(); setFx(id, { on: !wasOn }); };
        const up = () => {
            if (!pressAt) return;
            const held = performance.now() - pressAt;
            pressAt = 0;
            if (!wasOn && held > 350) setFx(id, { on: false });
        };
        holdButton(onBtn, down, up);
        const midi = window.djMidi;
        if (midi) {
            midi.register(`${id}.fx.beat.on`, { label: `Deck ${id} · Efecto ON`, type: 'button', press: down, release: up });
            midi.register(`${id}.fx.beat.type`, { label: `Deck ${id} · Efecto siguiente`, type: 'button', press: () => fxNextType(id) });
            midi.register(`${id}.fx.beat.dn`, { label: `Deck ${id} · Efecto: división más corta`, type: 'button', press: () => fxStep(id, -1) });
            midi.register(`${id}.fx.beat.up`, { label: `Deck ${id} · Efecto: división más larga`, type: 'button', press: () => fxStep(id, 1) });
            midi.register(`${id}.fx.beat.depth`, { label: `Deck ${id} · Efecto: cantidad`, type: 'abs', set: x => setFx(id, { depth: x }) });
        }
        updateFxUi(id);
    }
    function updateFxUi(id) {
        const box = document.querySelector(`.dk-fxu[data-deck="${id}"]`);
        if (!box) return;
        const st = fxState(id), def = fxDef(st.type);
        const typeSel = box.querySelector('.dk-fxu-type');
        if (typeSel.value !== st.type && document.activeElement !== typeSel) typeSel.value = st.type;
        typeSel.title = def.tip;
        const lab = def.beats ? fxBeatsLabel(st.beats) : '—';
        const be = box.querySelector('.dk-fxu-beats');
        if (be.textContent !== lab) be.textContent = lab;
        box.querySelector('.dk-fxu-dn').disabled = !def.beats || def.beats.indexOf(st.beats) <= 0;
        box.querySelector('.dk-fxu-up').disabled = !def.beats || def.beats.indexOf(st.beats) >= def.beats.length - 1;
        const depth = box.querySelector('.dk-fxu-depth');
        const dv = String(Math.round(st.depth * 100));
        if (depth.value !== dv && document.activeElement !== depth) depth.value = dv;
        box.classList.toggle('on', st.on);
        box.querySelector('.dk-fxu-on').classList.toggle('active', st.on);
    }

    // -------------------------------------------------------------------------
    // Dibujo
    // -------------------------------------------------------------------------
    function sizeCanvas(c) {
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(c.clientWidth * dpr));
        const h = Math.max(1, Math.round(c.clientHeight * dpr));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; }
        return false;
    }

    function bandMax(wf, i0, i1, n) {
        let p = 0, l = 0, m = 0, h = 0;
        i0 = Math.max(0, i0); i1 = Math.min(n, i1);
        for (let i = i0; i < i1; i++) {
            const o = i * 4;
            if (wf[o] > p) p = wf[o];
            if (wf[o + 1] > l) l = wf[o + 1];
            if (wf[o + 2] > m) m = wf[o + 2];
            if (wf[o + 3] > h) h = wf[o + 3];
        }
        return [p, l, m, h];
    }

    // Capas: graves (color del deck), medios (violeta), agudos (blanco)
    function drawBands(ctx, d, x0, w, h, binAt, opts = {}) {
        const n = d.wf.length / 4;
        const mid = h / 2;
        const [r, g, b] = DECK_COLORS[d.id];
        const low = new Path2D(), midP = new Path2D(), high = new Path2D(), peak = new Path2D();
        for (let x = 0; x < w; x++) {
            const [i0, i1] = binAt(x);
            if (i1 <= 0 || i0 >= n) continue;
            const [p, l, m, hi] = bandMax(d.wf, i0, Math.max(i0 + 1, i1), n);
            const ph = (p / 255) * mid * 0.98;
            const lh = (l / 255) * mid * 0.95;
            const mh = (m / 255) * mid * 0.7;
            const hh = (hi / 255) * mid * 0.45;
            peak.rect(x0 + x, mid - ph, 1, ph * 2);
            low.rect(x0 + x, mid - lh, 1, lh * 2);
            midP.rect(x0 + x, mid - mh, 1, mh * 2);
            high.rect(x0 + x, mid - hh, 1, hh * 2);
        }
        ctx.fillStyle = `rgba(${r},${g},${b},0.22)`; ctx.fill(peak);
        ctx.fillStyle = `rgba(${r},${g},${b},${opts.dim ? 0.55 : 0.85})`; ctx.fill(low);
        ctx.fillStyle = `rgba(196,140,255,${opts.dim ? 0.55 : 0.85})`; ctx.fill(midP);
        ctx.fillStyle = `rgba(255,255,255,${opts.dim ? 0.6 : 0.9})`; ctx.fill(high);
    }

    function sectionsOf(d) {
        const b = d.libId && window.djBass ? window.djBass.cached(d.libId) : null;
        return b && b.data && b.data.sections ? b.data.sections : null;
    }

    function drawZoom(d) {
        const c = d.ui.zoom;
        if (!c) return;
        sizeCanvas(c);
        const ctx = c.getContext('2d');
        const w = c.width, h = c.height;
        const dpr = window.devicePixelRatio || 1;
        ctx.clearRect(0, 0, w, h);
        const span = ZOOMS[zoomIdx];
        const t = hasTrack(d.id) ? pos(d.id) : 0;
        const pxPerSec = w / span;
        const t0 = t - span / 2;
        const xOf = tt => (tt - t0) * pxPerSec;

        if (!d.track || !hasTrack(d.id)) {
            label(ctx, w, h, dpr, `DECK ${d.id} · sin tema`);
            return;
        }
        // Loop
        if (d.loop) {
            ctx.fillStyle = d.wl ? 'rgba(34,197,94,0.22)' : 'rgba(34,197,94,0.14)';
            ctx.fillRect(xOf(d.loop.start), 0, (d.loop.end - d.loop.start) * pxPerSec, h);
        }
        if (d.wf) {
            const rate = d.wfRate;
            drawBands(ctx, d, 0, w, h, x => {
                const ta = t0 + x / pxPerSec;
                return [Math.floor(ta * rate), Math.floor((ta + 1 / pxPerSec) * rate)];
            });
        } else {
            label(ctx, w, h, dpr, d.libId ? 'Analizando forma de onda…' : 'Sin análisis (tema fuera de la biblioteca)');
        }
        // Parte ya reproducida, apenas atenuada
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(0, 0, w / 2, h);

        // Beatgrid
        const g = deckGrid(d.id);
        const firstBeat = Math.ceil((t0 - g.offset) / g.beat);
        const lastBeat = Math.floor((t0 + span - g.offset) / g.beat);
        ctx.font = `${9 * dpr}px JetBrains Mono, monospace`;
        for (let k = firstBeat; k <= lastBeat; k++) {
            const x = Math.round(xOf(g.offset + k * g.beat)) + 0.5;
            const isBar = ((k % 4) + 4) % 4 === 0;
            const bar = Math.floor(k / 4) + 1;
            const isPhrase = isBar && ((bar - 1) % 16 + 16) % 16 === 0;
            ctx.strokeStyle = isPhrase ? 'rgba(250,204,21,0.75)' : isBar ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.12)';
            ctx.lineWidth = isPhrase ? 2 * dpr : 1 * dpr;
            ctx.beginPath();
            ctx.moveTo(x, isBar ? 0 : h * 0.82);
            ctx.lineTo(x, h);
            ctx.stroke();
            if (isBar && span <= 16 && bar > 0) {
                ctx.fillStyle = isPhrase ? 'rgba(250,204,21,0.9)' : 'rgba(255,255,255,0.45)';
                ctx.fillText(String(bar), x + 3 * dpr, 10 * dpr);
            }
        }
        // Secciones (análisis del bajo)
        const secs = sectionsOf(d);
        if (secs) {
            ctx.font = `bold ${9 * dpr}px Montserrat, sans-serif`;
            secs.forEach(s => {
                const x = xOf(s[0]);
                if (x < -200 || x > w) return;
                ctx.fillStyle = SECTION_COLORS[s[2]] || '#64748b';
                ctx.fillRect(Math.max(0, x), h - 3 * dpr, Math.min(w, xOf(s[1])) - Math.max(0, x), 3 * dpr);
                if (x >= 0) ctx.fillText(s[2], x + 3 * dpr, h - 6 * dpr);
            });
        }
        // Entrada/salida del setlist
        markers(ctx, d, xOf, h, dpr, w);
        // Hot cues
        d.cues.forEach(cue => {
            const x = xOf(cue.time);
            if (x < -20 || x > w + 20) return;
            ctx.fillStyle = cue.color || CUE_COLORS[cue.slot];
            ctx.fillRect(x - dpr, 0, 2 * dpr, h);
            ctx.fillRect(x, h - 14 * dpr, 13 * dpr, 14 * dpr);
            ctx.fillStyle = '#000';
            ctx.fillText(String(cue.slot + 1), x + 3 * dpr, h - 3 * dpr);
        });
        // Punto de CUE
        const cx = xOf(d.cuePoint);
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(cx - 5 * dpr, 0); ctx.lineTo(cx + 5 * dpr, 0); ctx.lineTo(cx, 7 * dpr); ctx.fill();
        // SLIP: dónde va el tema por abajo
        if (d.slipPos !== null) {
            ctx.fillStyle = 'rgba(250, 204, 21, 0.85)';
            ctx.fillRect(xOf(d.slipPos) - dpr, 0, 2 * dpr, h);
        }
        // Loop IN marcado
        if (d.loopIn !== null) {
            ctx.fillStyle = '#22c55e';
            ctx.fillRect(xOf(d.loopIn) - dpr, 0, 2 * dpr, h);
        }
        // Cabezal
        ctx.fillStyle = '#fff';
        ctx.fillRect(w / 2 - dpr, 0, 2 * dpr, h);
    }

    function markers(ctx, d, xOf, h, dpr, w) {
        const tr = d.track;
        if (!tr) return;
        const entry = parseInt(tr.entryBar), exit = parseInt(tr.exitBar);
        const items = [];
        if (entry) items.push([barTimeFor(tr, entry, d.id), 'IN', '#22c55e']);
        if (exit) items.push([barTimeFor(tr, exit, d.id), 'OUT', '#ef4444']);
        items.forEach(([tt, txt, color]) => {
            const x = xOf(tt);
            if (x < -30 || x > w + 30) return;
            ctx.strokeStyle = color;
            ctx.lineWidth = 2 * dpr;
            ctx.setLineDash([4 * dpr, 3 * dpr]);
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = color;
            ctx.fillText(txt, x + 3 * dpr, h / 2);
        });
    }

    function label(ctx, w, h, dpr, text) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.font = `${11 * dpr}px Montserrat, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText(text, w / 2, h / 2 + 4 * dpr);
        ctx.textAlign = 'left';
    }

    function buildOverview(d) {
        const c = d.ui.overview;
        if (!c || !d.wf) { d.overview = null; return; }
        sizeCanvas(c);
        const off = document.createElement('canvas');
        off.width = c.width; off.height = c.height;
        const n = d.wf.length / 4;
        drawBands(off.getContext('2d'), d, 0, off.width, off.height, x => {
            const i0 = Math.floor((x / off.width) * n);
            return [i0, Math.floor(((x + 1) / off.width) * n)];
        }, { dim: true });
        d.overview = off;
    }

    function drawOverview(d) {
        const c = d.ui.overview;
        if (!c) return;
        if (sizeCanvas(c) && d.wf) buildOverview(d);
        const ctx = c.getContext('2d');
        const w = c.width, h = c.height, dpr = window.devicePixelRatio || 1;
        ctx.clearRect(0, 0, w, h);
        const dur = (d.el && d.el.duration) || (d.info && d.info.duration) || 0;
        if (d.overview) ctx.drawImage(d.overview, 0, 0);
        if (!dur || !hasTrack(d.id)) return;
        const xOf = tt => (tt / dur) * w;
        const secs = sectionsOf(d);
        if (secs) secs.forEach(s => {
            ctx.fillStyle = SECTION_COLORS[s[2]] || '#64748b';
            ctx.globalAlpha = 0.85;
            ctx.fillRect(xOf(s[0]), h - 3 * dpr, Math.max(1, xOf(s[1]) - xOf(s[0]) - dpr), 3 * dpr);
            ctx.globalAlpha = 1;
        });
        const x = (pos(d.id) / dur) * w;
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(0, 0, x, h);
        if (d.loop) { ctx.fillStyle = 'rgba(34,197,94,0.35)'; ctx.fillRect(xOf(d.loop.start), 0, Math.max(2, xOf(d.loop.end) - xOf(d.loop.start)), h); }
        ctx.font = `${8 * dpr}px JetBrains Mono, monospace`;
        markers(ctx, d, xOf, h, dpr, w);
        d.cues.forEach(cue => { ctx.fillStyle = cue.color || CUE_COLORS[cue.slot]; ctx.fillRect(xOf(cue.time) - dpr, 0, 2 * dpr, h); });
        ctx.fillStyle = '#fff';
        ctx.fillRect(x - dpr, 0, 2 * dpr, h);
    }

    // -------------------------------------------------------------------------
    // Construcción de la interfaz
    // -------------------------------------------------------------------------
    function btn(html, cls, title, midiId, midiLabel, midiDef) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `mx-btn ${cls}`;
        b.innerHTML = html;
        if (title) b.title = title;
        if (midiId) {
            b.dataset.midiId = midiId;
            if (window.djMidi) window.djMidi.register(midiId, Object.assign({ label: midiLabel || title, type: 'button', press: () => b.dispatchEvent(new MouseEvent('click')) }, midiDef));
        }
        return b;
    }

    // Botón que se mantiene apretado (CUE): mouse o dedo
    function holdButton(b, down, up) {
        b.addEventListener('pointerdown', e => {
            if (e.button !== 0) return;
            try { b.setPointerCapture(e.pointerId); } catch (err) { }
            down();
        });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => b.addEventListener(ev, up));
    }

    function buildWaves(host) {
        const wrap = document.createElement('div');
        wrap.className = 'dk-waves';
        wrap.innerHTML = `
            <div class="dk-toolbar">
                <span class="dk-tool-title"><i class="fa-solid fa-wave-square"></i> DECKS</span>
                <button type="button" class="mx-btn" id="dk-zoom-out" title="Alejar (rueda del mouse sobre la forma de onda)"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
                <span class="dk-zoom-val" id="dk-zoom-val"></span>
                <button type="button" class="mx-btn" id="dk-zoom-in" title="Acercar"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
                <button type="button" class="mx-btn dk-q" id="dk-quantize" title="Quantize: cues, loops y saltos se ajustan al beat">Q</button>
                <button type="button" class="mx-btn dk-slip" id="dk-slip" title="SLIP: con un loop tuyo puesto, el tema sigue corriendo por abajo; al salir del loop vuelve justo ahí (como si nunca hubieras loopeado)" data-midi-id="slip">SLIP</button>
                <label class="dk-inline" title="Tamaño del salto de compases (botones ‹ ›)">SALTO
                    <select id="dk-jump-bars">
                        <option value="0.25">1 beat</option><option value="0.5">2 beats</option>
                        <option value="1">1 comp.</option><option value="2">2 comp.</option><option value="4">4 comp.</option>
                        <option value="8">8 comp.</option><option value="16">16 comp.</option><option value="32">32 comp.</option>
                    </select>
                </label>
                <span class="dk-sep"></span>
                <span class="dk-looper" id="dk-looper" title="Loops sin cortes (grabación del propio deck)">LOOPER</span>
                <span class="dk-sep"></span>
                <span class="dk-phase-val" id="dk-phase-val" title="Fase entre los decks: cuánto se adelanta (+) o se atrasa (−) el beat del otro deck contra el que está al aire">FASE —</span>
                <button type="button" class="mx-btn" id="dk-grid-edit" title="Editar la grilla de los decks (correrla, el 1, BPM ×2 o ÷2). Se guarda sola en la biblioteca">GRILLA</button>
                <span class="dk-sep"></span>
                <button type="button" class="mx-btn" id="btn-midi-learn" title="Asignar controles de pantalla a tu controlador MIDI"><i class="fa-solid fa-plug"></i> MIDI LEARN</button>
                <button type="button" class="mx-btn" id="btn-midi-clear" title="Borrar asignaciones MIDI aprendidas"><i class="fa-solid fa-eraser"></i></button>
                <span class="dk-midi-status" id="midi-learn-status"></span>
                <span class="dk-flash" id="dk-flash"></span>
                <div class="dk-fxus">${fxUnitHtml('A')}${fxUnitHtml('B')}</div>
            </div>
            <div class="dk-wave-row dk-wave-a"><span class="dk-wave-tag">A</span><canvas class="dk-zoom" data-deck="A"></canvas>${gridToolsHtml('A')}</div>
            <div class="dk-phase-row"><canvas class="dk-phase" id="dk-phase" title="Fase entre los decks (centro = juntos)"></canvas></div>
            <div class="dk-wave-row dk-wave-b"><span class="dk-wave-tag">B</span><canvas class="dk-zoom" data-deck="B"></canvas>${gridToolsHtml('B')}</div>`;
        host.insertBefore(wrap, host.firstChild);

        ['A', 'B'].forEach(id => {
            const c = wrap.querySelector(`.dk-zoom[data-deck="${id}"]`);
            D[id].ui.zoom = c;
            // Arrastrar = desplazarse por el tema; rueda = zoom
            let drag = null;
            c.addEventListener('pointerdown', e => {
                if (!hasTrack(id)) return;
                drag = { x: e.clientX, t: pos(id) };
                c.setPointerCapture(e.pointerId);
            });
            c.addEventListener('pointermove', e => {
                if (!drag) return;
                const span = ZOOMS[zoomIdx];
                seek(id, drag.t - ((e.clientX - drag.x) / c.clientWidth) * span, { keepLoop: true });
            });
            c.addEventListener('pointerup', () => { drag = null; });
            c.addEventListener('pointercancel', () => { drag = null; });
            c.addEventListener('wheel', e => { e.preventDefault(); setZoom(zoomIdx + (e.deltaY > 0 ? 1 : -1)); }, { passive: false });
        });

        wrap.querySelector('#dk-grid-edit').addEventListener('click', () => setGridEdit(!gridEdit));
        wrap.querySelectorAll('.dk-grid-tools').forEach(box => box.addEventListener('click', e => {
            const b = e.target.closest('[data-g]');
            if (b) gridAction(box.dataset.deck, b.dataset.g, e.shiftKey);
        }));
        wrap.querySelector('#dk-zoom-in').addEventListener('click', () => setZoom(zoomIdx - 1));
        wrap.querySelector('#dk-zoom-out').addEventListener('click', () => setZoom(zoomIdx + 1));
        const qBtn = wrap.querySelector('#dk-quantize');
        qBtn.addEventListener('click', () => {
            quantize = !quantize;
            localStorage.setItem('dj_palooza_quantize', quantize ? '1' : '0');
            updateButtons();
        });
        wrap.querySelector('#dk-slip').addEventListener('click', () => setSlip(!slip));
        if (window.djMidi) window.djMidi.register('slip', { label: 'SLIP', type: 'button', press: () => setSlip(!slip) });
        const jump = wrap.querySelector('#dk-jump-bars');
        jump.value = String(jumpBars);
        jump.addEventListener('change', () => { jumpBars = parseFloat(jump.value) || 4; localStorage.setItem('dj_palooza_jump', jumpBars); });

        wrap.querySelectorAll('.dk-fxu').forEach(bindFxUnit);
        wrap.querySelector('#btn-midi-learn').addEventListener('click', () => window.djMidi && window.djMidi.setLearning(!window.djMidi.isLearning()));
        wrap.querySelector('#btn-midi-clear').addEventListener('click', () => window.djMidi && window.djMidi.clearAll());
        setZoom(zoomIdx);
    }

    // -------------------------------------------------------------------------
    // Medidor de fase entre los decks
    // -------------------------------------------------------------------------
    let phaseEma = null;
    function phaseInfo() {
        const st = app().state ? app().state() : null;
        const m = st && st.activeDeck ? st.activeDeck : 'A', s = other(m);
        if (!hasTrack(m) || !hasTrack(s) || !D[m].track || !D[s].track) return null;
        const diff = beatPos(s) - beatPos(m);
        const beats = wrapHalf(diff);                                  // + = el otro va adelantado
        const ms = beats * deckGrid(s).beat / (baseRate(s) || 1) * 1000;
        const barOff = Math.round(((diff % 4) + 6) % 4 - 2);           // beats corridos dentro del compás
        return { m, s, beats, ms, barOff, playing: isPlaying(m) && isPlaying(s) };
    }

    function drawPhase() {
        const c = document.getElementById('dk-phase');
        const val = document.getElementById('dk-phase-val');
        if (!c) return;
        sizeCanvas(c);
        const ctx = c.getContext('2d');
        const w = c.width, h = c.height, dpr = window.devicePixelRatio || 1;
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        [0.25, 0.75].forEach(f => ctx.fillRect(Math.round(w * f), h * 0.3, dpr, h * 0.4));
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.fillRect(Math.round(w / 2 - dpr / 2), 0, dpr, h);
        const p = phaseInfo();
        if (!p) { phaseEma = null; if (val) val.textContent = 'FASE —'; return; }
        phaseEma = phaseEma === null || Math.abs(p.ms - phaseEma) > 30 ? p.ms : phaseEma * 0.75 + p.ms * 0.25;
        const ms = phaseEma, a = Math.abs(ms);
        const color = !p.playing ? 'rgba(255,255,255,0.35)' : a <= 10 ? '#22c55e' : a <= 25 ? '#eab308' : '#ef4444';
        const x = w / 2 + clamp(p.beats / 0.5, -1, 1) * (w / 2 - 3 * dpr);
        ctx.fillStyle = color;
        ctx.fillRect(Math.min(x, w / 2), h * 0.25, Math.abs(x - w / 2), h * 0.5);
        ctx.fillRect(x - 2 * dpr, 0, 4 * dpr, h);
        if (val) {
            const txt = `FASE ${p.s} ${ms >= 0 ? '+' : '−'}${a.toFixed(0)} ms${p.barOff ? ` · el 1 a ${p.barOff > 0 ? '+' : '−'}${Math.abs(p.barOff)} beat` : ''}`;
            if (val.textContent !== txt) val.textContent = txt;
            val.style.color = p.playing ? color : '';
        }
    }

    // -------------------------------------------------------------------------
    // Editor de grilla en el deck (se guarda en la biblioteca: datos del usuario, mandan)
    // -------------------------------------------------------------------------
    let gridEdit = false;
    function gridToolsHtml(id) {
        return `<div class="dk-grid-tools" data-deck="${id}" hidden>
            <div class="dk-grid-line">
                <button type="button" class="mx-btn" data-g="earlier" title="Correr la grilla 5 ms hacia atrás (Shift: 1 ms)">‹</button>
                <button type="button" class="mx-btn" data-g="later" title="Correr la grilla 5 ms hacia adelante (Shift: 1 ms)">›</button>
                <button type="button" class="mx-btn" data-g="half" title="Correr la grilla medio beat (si quedó en el contratiempo)">½ BEAT</button>
                <button type="button" class="mx-btn" data-g="one" title="El beat más cercano al cabezal pasa a ser el 1 del compás">EL 1 ACÁ</button>
                <button type="button" class="mx-btn" data-g="undo" title="Volver a la grilla de antes de editar">DESHACER</button>
            </div>
            <div class="dk-grid-line">
                <button type="button" class="mx-btn" data-g="div2" title="BPM a la mitad">÷2</button>
                <button type="button" class="mx-btn" data-g="slower" title="BPM −0,01 (Shift: −0,1); queda fijo el beat del cabezal">−</button>
                <span class="dk-grid-val" data-gv></span>
                <button type="button" class="mx-btn" data-g="faster" title="BPM +0,01 (Shift: +0,1); queda fijo el beat del cabezal">+</button>
                <button type="button" class="mx-btn" data-g="mul2" title="BPM al doble">×2</button>
            </div>
        </div>`;
    }

    function setGridEdit(on) {
        gridEdit = !!on;
        const b = document.getElementById('dk-grid-edit');
        if (b) b.classList.toggle('active', gridEdit);
        document.querySelectorAll('.dk-grid-tools').forEach(x => { x.hidden = !gridEdit; });
        ['A', 'B'].forEach(updateGridTools);
    }

    function updateGridTools(id) {
        const box = document.querySelector(`.dk-grid-tools[data-deck="${id}"]`);
        if (!box || box.hidden) return;
        const v = box.querySelector('[data-gv]');
        const d = D[id];
        if (!hasTrack(id) || !d.libId) { v.textContent = 'sin tema'; return; }
        const g = deckGrid(id);
        v.textContent = `${g.bpm.toFixed(2)} BPM · 1 en ${g.offset.toFixed(3)} s`;
        box.querySelector('[data-g="undo"]').disabled = !(d.gridUndo && d.gridUndo.libId === d.libId);
    }

    function gridAction(id, what, fine) {
        const d = D[id];
        if (!hasTrack(id) || !d.libId || !d.info) { flash(`Deck ${id}: el tema no está en la biblioteca (o todavía no se analizó)`); return; }
        const pilot = window.djPilot;
        const tr = pilot && pilot.transition && pilot.transition();
        if (tr && (tr.I === id || tr.O === id)) { flash('Esperá a que termine la mezcla para tocar la grilla'); return; }
        const g = deckGrid(id);
        if (!d.gridUndo || d.gridUndo.libId !== d.libId) d.gridUndo = { libId: d.libId, bpm: g.bpm, offset: g.offset };
        const p = pos(id);
        const nBeat = Math.round((p - g.offset) / g.beat);
        const anchor = g.offset + nBeat * g.beat;
        let bpm = g.bpm, off = g.offset;
        const step = fine ? 0.001 : 0.005;
        if (what === 'earlier') off -= step;
        else if (what === 'later') off += step;
        else if (what === 'half') off += g.beat / 2;
        else if (what === 'one') off = anchor;
        else if (what === 'mul2') bpm = g.bpm * 2;
        else if (what === 'div2') bpm = g.bpm / 2;
        else if (what === 'faster' || what === 'slower') {
            bpm = g.bpm + (what === 'faster' ? 1 : -1) * (fine ? 0.1 : 0.01);
            off = anchor - nBeat * (60 / bpm);
        } else if (what === 'undo') {
            if (!d.gridUndo || d.gridUndo.libId !== d.libId) return;
            bpm = d.gridUndo.bpm; off = d.gridUndo.offset;
            d.gridUndo = null;
        }
        if (!(bpm >= 40 && bpm <= 250)) { flash('Ese BPM queda fuera de rango'); return; }
        // Con el BPM cambiando, SYNC seguiría a un tempo que no es: se apaga en los dos decks
        if (Math.abs(bpm - g.bpm) > 1e-6) ['A', 'B'].forEach(x => { if (D[x].sync) toggleSync(x); });
        setGrid(id, bpm, off);
    }

    function setGrid(id, bpm, offset) {
        const d = D[id];
        const bar = 240 / bpm;
        bpm = Math.round(bpm * 1000) / 1000;
        // El compás 1 se queda donde estaba: de las vueltas de compás posibles, la más cerca de la grilla
        // anterior. Si la grilla diera la vuelta (por ejemplo al correrla antes del arranque), los
        // compases de entrada y salida marcados pasarían a ser otros. Puede quedar un pelito negativa.
        const prev = deckGrid(id).offset;
        offset = offset - bar * Math.round((offset - prev) / bar);
        offset = Math.round(offset * 10000) / 10000;
        d.info.bpm = bpm;
        d.info.gridOffset = offset;
        const lt = window.djLibrary && window.djLibrary.get(d.libId);
        if (lt) { lt.bpm = bpm; lt.gridOffset = offset; }
        updateGridTools(id);
        const libId = d.libId;
        clearTimeout(d.gridSaveT);
        d.gridSaveT = setTimeout(async () => {
            try {
                const res = await fetch(`api/track/${encodeURIComponent(libId)}`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bpm, gridOffset: offset })
                });
                if (!res.ok) throw new Error(`Error ${res.status}`);
                flash(`Grilla guardada: ${bpm.toFixed(2)} BPM`);
            } catch (e) { flash(`No se pudo guardar la grilla: ${e.message}`); }
        }, 700);
    }

    function setZoom(i) {
        zoomIdx = clamp(i, 0, ZOOMS.length - 1);
        localStorage.setItem('dj_palooza_zoom', zoomIdx);
        const el = document.getElementById('dk-zoom-val');
        if (el) el.textContent = `${ZOOMS[zoomIdx]}s`;
    }

    function buildDeckControls(id) {
        const parts = window.djMixerParts;
        if (!parts) return;
        const strip = parts.strips[id];
        const d = D[id];

        // Tonalidad y tiempo que falta en la cabecera (el tiempo, grande y en rojo los últimos 30 s)
        const keyEl = document.createElement('span');
        keyEl.className = 'mx-deck-key';
        keyEl.title = 'Tonalidad (Camelot). Con keylock apagado refleja el cambio de pitch';
        strip.head.insertBefore(keyEl, strip.head.querySelector('.mx-deck-bpm'));
        d.ui.key = keyEl;
        const remEl = document.createElement('span');
        remEl.className = 'mx-deck-remain';
        remEl.title = 'Tiempo que falta (titila en rojo los últimos 30 segundos)';
        remEl.textContent = '-00:00.0';
        strip.head.appendChild(remEl);
        d.ui.remain = remEl;

        // Vista general del tema, con el tiempo que pasó
        const ov = document.createElement('div');
        ov.className = 'dk-overview-wrap';
        ov.innerHTML = `<canvas class="dk-overview"></canvas>
            <span class="dk-time dk-elapsed">00:00.0</span>`;
        strip.el.insertBefore(ov, strip.body);
        d.ui.overview = ov.querySelector('canvas');
        d.ui.elapsed = ov.querySelector('.dk-elapsed');
        d.ui.overview.addEventListener('pointerdown', e => {
            const dur = (d.el && d.el.duration) || 0;
            if (!dur) return;
            const r = d.ui.overview.getBoundingClientRect();
            seek(id, ((e.clientX - r.left) / r.width) * dur);
        });

        // Controles del deck, del lado de afuera hacia el mixer: CUE y PLAY grandes (CUE arriba, como en
        // las bandejas); SYNC y nudge, IN/OUT y saltos, eco y reverb; y los pads y loops
        const col = document.createElement('div');
        col.className = 'mx-col dk-transport';
        const play = btn('<i class="fa-solid fa-play"></i>', 'dk-play', `Play/pausa deck ${id}`, `${id}.play`, `Deck ${id} · Play/Pausa`);
        const cue = btn('CUE', 'dk-cue', 'Sonando: vuelve al punto de CUE y pausa · Parado en el CUE: suena mientras lo mantenés (con PLAY sigue) · Parado en otro lado: marca ahí el CUE',
            `${id}.cue`, `Deck ${id} · Cue`, { press: () => cueDown(id), release: () => cueUp(id) });
        const sync = btn('SYNC', 'dk-sync', 'Igualar tempo y fase con el otro deck', `${id}.sync`, `Deck ${id} · Sync`);
        const nl = btn('<i class="fa-solid fa-backward"></i>', 'dk-nudge', 'Frenar (mantener apretado)');
        const nr = btn('<i class="fa-solid fa-forward"></i>', 'dk-nudge', 'Acelerar (mantener apretado)');
        play.addEventListener('click', () => togglePlay(id));
        holdButton(cue, () => cueDown(id), () => cueUp(id));
        sync.addEventListener('click', () => toggleSync(id));
        [[nl, -1], [nr, 1]].forEach(([b, dir]) => {
            b.addEventListener('pointerdown', () => nudgeStart(id, dir));
            ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => nudgeEnd(id)));
        });
        const big = document.createElement('div'); big.className = 'dk-big';
        big.append(cue, play);
        const row2 = document.createElement('div'); row2.className = 'dk-row';
        row2.append(sync, nl, nr);

        const pads = document.createElement('div');
        pads.className = 'dk-pads';
        for (let i = 0; i < 8; i++) {
            const p = btn(String(i + 1), 'dk-pad', `Hot cue ${i + 1} · clic: marcar/saltar · clic derecho o Shift+clic: borrar`, `${id}.hotcue.${i}`, `Deck ${id} · Hot cue ${i + 1}`);
            p.addEventListener('click', e => hotCue(id, i, e.shiftKey));
            p.addEventListener('contextmenu', e => { e.preventDefault(); hotCue(id, i, true); });
            pads.appendChild(p);
        }
        const loops = document.createElement('div');
        loops.className = 'dk-loops';
        LOOP_BARS.forEach(b => {
            const l = btn(String(b), 'dk-loop', `Loop de ${b} compás${b > 1 ? 'es' : ''}`, `${id}.loop.${b}`, `Deck ${id} · Loop ${b}`);
            l.dataset.bars = b;
            l.addEventListener('click', () => loopButton(id, b));
            loops.appendChild(l);
        });
        const half = btn('½', 'dk-loop-op', 'Loop a la mitad', `${id}.loop.half`, `Deck ${id} · Loop ½`);
        const dbl = btn('×2', 'dk-loop-op', 'Loop al doble', `${id}.loop.double`, `Deck ${id} · Loop ×2`);
        const exit = btn('EXIT', 'dk-loop-op dk-loop-exit', 'Salir del loop · sin loop: RELOOP (vuelve a activar el último)', `${id}.loop.exit`, `Deck ${id} · Salir del loop / Reloop`);
        half.addEventListener('click', () => loopResize(id, 0.5));
        dbl.addEventListener('click', () => loopResize(id, 2));
        exit.addEventListener('click', () => exitButton(id));
        loops.append(half, dbl, exit);

        // IN / OUT manual y saltos de compases
        const lio = document.createElement('div');
        lio.className = 'dk-row dk-loopio';
        const lin = btn('IN', 'dk-loop-in', 'Marcar el inicio del loop', `${id}.loop.in`, `Deck ${id} · Loop IN`);
        const lout = btn('OUT', 'dk-loop-out', 'Marcar el final del loop (arranca el loop)', `${id}.loop.out`, `Deck ${id} · Loop OUT`);
        const jb = btn('‹', 'dk-jump', 'Saltar compases hacia atrás (tamaño en SALTO)', `${id}.jump.back`, `Deck ${id} · Salto atrás`);
        const jf = btn('›', 'dk-jump', 'Saltar compases hacia adelante (tamaño en SALTO)', `${id}.jump.fwd`, `Deck ${id} · Salto adelante`);
        lin.addEventListener('click', () => loopInPress(id));
        lout.addEventListener('click', () => { const p0 = pos(id); loopOutPress(id); slipStart(id, p0); });
        jb.addEventListener('click', () => beatJump(id, -jumpBars));
        jf.addEventListener('click', () => beatJump(id, jumpBars));
        lio.append(lin, lout, jb, jf);

        // Efectos
        const fx = document.createElement('div');
        fx.className = 'dk-row dk-fx';
        const echo = btn('ECO', 'dk-echo', 'Eco a tempo (½ beat). La cola sigue aunque bajes el fader', `${id}.fx.echo`, `Deck ${id} · Eco`);
        const rev = btn('REV', 'dk-rev', 'Reverb', `${id}.fx.reverb`, `Deck ${id} · Reverb`);
        echo.addEventListener('click', () => toggleEcho(id));
        rev.addEventListener('click', () => toggleReverb(id));
        fx.append(echo, rev);

        const btns = document.createElement('div'); btns.className = 'dk-btns';
        btns.append(row2, lio, fx);
        col.append(big, btns, pads, loops);
        if (id === 'A') strip.body.insertBefore(col, strip.body.firstChild);
        else strip.body.appendChild(col);
        Object.assign(d.ui, { play, cue, sync, pads, loops, lin, echo, rev, exit });
        renderPads(d);
    }

    function renderPads(d) {
        if (!d.ui.pads) return;
        Array.from(d.ui.pads.children).forEach((p, i) => {
            const c = d.cues.find(x => x.slot === i);
            p.classList.toggle('set', !!c);
            p.style.setProperty('--pad', c ? (c.color || CUE_COLORS[i]) : 'transparent');
        });
    }

    function updateButtons() {
        ['A', 'B'].forEach(id => {
            const d = D[id];
            if (!d.ui.play) return;
            const playing = isPlaying(id);
            d.ui.play.classList.toggle('active', playing);
            const icon = playing ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
            if (d.ui.play.innerHTML !== icon) d.ui.play.innerHTML = icon;
            d.ui.sync.classList.toggle('active', d.sync);
            d.ui.cue.classList.toggle('active', !!d.cueHold);
            // Como la luz del controlador: CUE prendido con el deck parado y un tema cargado
            d.ui.cue.classList.toggle('lit', !playing && hasTrack(id));
            const exitTxt = d.loop || !d.lastLoop ? 'EXIT' : 'RELOOP';
            if (d.ui.exit && d.ui.exit.textContent !== exitTxt) d.ui.exit.textContent = exitTxt;
            Array.from(d.ui.loops.querySelectorAll('.dk-loop')).forEach(l =>
                l.classList.toggle('active', !!d.loop && d.loop.bars === parseFloat(l.dataset.bars)));
            const ex = d.ui.loops.querySelector('.dk-loop-exit');
            if (ex) ex.classList.toggle('active', !!d.loop);
            d.ui.lin.classList.toggle('active', d.loopIn !== null);
            const ed = engine.ready && engine.deck(id);
            d.ui.echo.classList.toggle('active', !!(ed && ed.state.echo));
            d.ui.rev.classList.toggle('active', !!(ed && ed.state.reverb));
            updateFxUi(id);
        });
        const q = document.getElementById('dk-quantize');
        if (q) q.classList.toggle('active', quantize);
        const sl = document.getElementById('dk-slip');
        if (sl) sl.classList.toggle('active', slip);
        const lp = document.getElementById('dk-looper');
        if (lp) {
            lp.classList.toggle('on', !!engine.looperReady);
            lp.title = engine.looperReady ? 'Loops sin cortes activos' : 'Looper no disponible: los loops saltan con el reproductor';
        }
    }

    // Tonalidad con el desplazamiento del pitch (keylock apagado)
    function shiftedCamelot(cam, semis) {
        const m = /(\d{1,2})\s*([AB])/i.exec(cam || '');
        if (!m) return cam || '';
        const n = ((parseInt(m[1]) - 1 + semis * 7) % 12 + 12) % 12 + 1;
        return `${n}${m[2].toUpperCase()}`;
    }
    // Semitonos que suena corrido el deck (keylock apagado)
    function semitoneShift(id) {
        const ed = engine.ready && engine.deck(id);
        if (!ed || ed.state.keylock) return 0;
        return Math.round(12 * Math.log2(ed.getRate()));
    }

    // mm:ss.d. Se redondea a décimas antes de separar minutos y segundos: si no, 6:59.97 sale "06:60.0"
    const fmt = s => {
        if (!isFinite(s) || s < 0) s = 0;
        const t = Math.round(s * 10) / 10;
        const m = Math.floor(t / 60), sec = t - m * 60;
        return `${String(m).padStart(2, '0')}:${sec.toFixed(1).padStart(4, '0')}`;
    };

    function updateInfo(d) {
        if (!d.ui.key) return;
        const info = d.info || (d.libId && window.djLibrary && window.djLibrary.get(d.libId)) || {};
        const cam = info.camelot || '';
        let txt = cam || (d.track && d.track.key) || '';
        const semis = semitoneShift(d.id);
        if (cam && semis) txt = `${shiftedCamelot(cam, semis)}*`;
        if (d.ui.key.textContent !== txt) d.ui.key.textContent = txt;
        const dur = (d.el && d.el.duration) || 0;
        const t = hasTrack(d.id) ? pos(d.id) : 0;
        d.ui.elapsed.textContent = fmt(t);
        d.ui.remain.textContent = '-' + fmt(dur - t);
        d.ui.remain.classList.toggle('warn', dur > 0 && dur - t < 30 && isPlaying(d.id));
    }

    // -------------------------------------------------------------------------
    // Bucle principal
    // -------------------------------------------------------------------------
    let lastBtnUpdate = 0;
    const playingSince = { A: 0, B: 0 };

    // La lógica (loops, SYNC, looper) va con un temporizador: sigue andando con la ventana
    // minimizada o tapada (el navegador no frena las páginas que están sonando). El dibujo
    // va con los cuadros de pantalla.
    let lastLogic = 0;
    function logicTick() {
        const now = performance.now();
        const dt = lastLogic ? clamp(now - lastLogic, 0, 250) : 0;
        lastLogic = now;
        ['A', 'B'].forEach(id => {
            const d = D[id];
            if (!d.el) return;
            looperTick(d);
            followTick(id);
            playLogTick(id, dt);
            slipTick(id, dt);
            playingSince[id] = isPlaying(id) ? (playingSince[id] || now) : 0;
        });

        // Si el deck en espera quedó sonando solo, pasa a ser el deck activo
        const st = app().state ? app().state() : null;
        if (st && !st.isTransitioning) {
            const idle = other(st.activeDeck);
            if (isPlaying(idle) && !isPlaying(st.activeDeck) && !D[idle].cueHold && now - playingSince[idle] > 400 && app().promoteDeck) {
                app().promoteDeck(idle);
            }
        }
        if (now - lastBtnUpdate > 150) { updateButtons(); fxTick(); lastBtnUpdate = now; }
    }

    function tick() {
        requestAnimationFrame(tick);
        if (document.hidden || !document.body.classList.contains('mixer-open')) return;
        ['A', 'B'].forEach(id => { drawZoom(D[id]); drawOverview(D[id]); updateInfo(D[id]); });
        drawPhase();
        if (gridEdit) ['A', 'B'].forEach(updateGridTools);
    }

    function flash(text) {
        const el = document.getElementById('dk-flash');
        if (!el) { console.warn(text); return; }
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(flash.t);
        flash.t = setTimeout(() => el.classList.remove('show'), 3500);
    }

    // Atajos de teclado (fuera de campos de texto)
    function keys(e) {
        if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === 'z' || k === 'n') { if (!e.repeat) cueDown(k === 'z' ? 'A' : 'B'); e.preventDefault(); return; }
        const map = {
            x: () => togglePlay('A'), b: () => togglePlay('B'),
            q: () => document.getElementById('dk-quantize').click()
        };
        const digit = e.code.match(/^Digit([1-8])$/);
        if (digit) { hotCue(e.shiftKey ? 'B' : 'A', parseInt(digit[1]) - 1, false); e.preventDefault(); return; }
        if (map[k]) { map[k](); e.preventDefault(); }
    }

    function init() {
        D.A.el = document.getElementById('local-player-a');
        D.B.el = document.getElementById('local-player-b');
        ['A', 'B'].forEach(id => {
            const d = D[id], el = d.el;
            if (!el) return;
            el.addEventListener('loadedmetadata', () => onSourceLoaded(id));
            el.addEventListener('emptied', () => resetLoop(d));
            el.addEventListener('play', () => { if (!d.wl) markDisc(d, el.currentTime); updateButtons(); });
            el.addEventListener('pause', () => { if (d.wl) stopWorklet(d, true); markDisc(d, null); updateButtons(); });
            el.addEventListener('seeking', () => { if (!d.wl) markDisc(d, el.currentTime); });
        });
        const host = document.getElementById('mixer-panel');
        if (host) buildWaves(host);
        buildDeckControls('A');
        buildDeckControls('B');
        document.addEventListener('keydown', keys);
        document.addEventListener('keyup', e => {
            const k = (e.key || '').toLowerCase();
            if (k === 'z') cueUp('A');
            if (k === 'n') cueUp('B');
        });
        // Si la ventana pierde el foco con el CUE apretado, se suelta
        window.addEventListener('blur', () => { cueUp('A'); cueUp('B'); });
        engine.on('change', e => { if (e && (e.param === 'looper' || e.param === 'echo' || e.param === 'reverb' || e.param === 'beatfx')) updateButtons(); });
        updateButtons();
        setInterval(logicTick, 16);
        requestAnimationFrame(tick);
    }

    window.djDecks = {
        D, pos, isPlaying, hasTrack, barTimeFor, gridFor, deckGrid, effectiveBpm, beatPos, barInfo, matchTempo, alignPhase, seek,
        setSync(id, on) { if (D[id].sync !== !!on) toggleSync(id); },
        glideToNative, cancelGlide, flash, libIdFor, snapBeat, beatJump, phraseLoop, setLoop,
        loopExit, loopBars, loopResize, loopInPress, loopOutPress, loopActive: id => D[id].loop, seamless: id => !!D[id].wl,
        hotCue, cuePress, cueDown, cueUp, togglePlay, nudgeStart, nudgeEnd, toggleEcho, toggleReverb, echoOut, semitoneShift,
        reloop, phaseInfo, setGridEdit, gridAction, setFx, fxState, fxList: () => FX_LIST.map(f => Object.assign({}, f)),
        loopButton, exitButton, setSlip, slip: () => slip, slipPos: id => D[id].slipPos,
        jumpBars: () => jumpBars,
        refresh(id) { refreshDeck(id); },
        invalidate(libId) { analysisCache.delete(libId); ['A', 'B'].forEach(id => { if (D[id].libId === libId) loadAnalysis(D[id]); }); }
    };
    document.addEventListener('DOMContentLoaded', init);
})();
