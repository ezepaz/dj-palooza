// =============================================================================
// DJ PALOOZA — Decks: formas de onda, beatgrid, SYNC, hot cues, loops y nudge
// Usa el análisis de la biblioteca (library.py) y el motor (audio-engine.js).
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const DECK_COLORS = { A: [236, 72, 153], B: [6, 182, 212] };
    const CUE_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899'];
    const ZOOMS = [4, 6, 8, 12, 16, 24, 32];
    const LOOP_BARS = [1, 2, 4, 8, 16, 32];
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const wrapHalf = x => x - Math.round(x); // a (-0.5, 0.5]

    let zoomIdx = Number(localStorage.getItem('dj_palooza_zoom') || 2);
    let quantize = localStorage.getItem('dj_palooza_quantize') !== '0';

    const analysisCache = new Map(); // libId -> { info, wf, wfRate } | Promise

    function makeDeck(id) {
        return {
            id, el: null, track: null, libId: null, info: null, wf: null, wfRate: 100,
            cues: [], cuePoint: 0, loop: null, sync: false, nudge: 0, glide: null,
            overview: null, loadToken: 0, errEma: 0, ui: {}
        };
    }
    const D = { A: makeDeck('A'), B: makeDeck('B') };
    const other = id => (id === 'A' ? 'B' : 'A');
    const app = () => window.djApp || {};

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
        return ((t === undefined ? D[id].el.currentTime : t) - g.offset) / g.beat;
    }
    function snapBeat(id, t, mode = 'round') {
        if (!quantize) return t;
        const g = deckGrid(id);
        const b = (t - g.offset) / g.beat;
        const n = mode === 'floor' ? Math.floor(b + 1e-3) : Math.round(b);
        return Math.max(0, g.offset + n * g.beat);
    }
    const isPlaying = id => !!(D[id].el && !D[id].el.paused && D[id].el.src);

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
        const track = app().deckTrack ? app().deckTrack(id) : (window.getDeckTrack ? window.getDeckTrack(id) : null);
        const libId = libIdFor(track);
        d.track = track;
        d.loop = null;
        if (libId !== d.libId || !d.info) {
            d.libId = libId;
            loadAnalysis(d);
        }
        d.cuePoint = track ? barTimeFor(track, parseInt(track.entryBar) || 1, id) : 0;
    }

    // -------------------------------------------------------------------------
    // Transporte
    // -------------------------------------------------------------------------
    function togglePlay(id) {
        const d = D[id];
        if (!d.el || !d.el.src) { flash(`Deck ${id} sin tema cargado`); return; }
        if (app().setDeckPlaying) app().setDeckPlaying(id, d.el.paused);
        else d.el.paused ? d.el.play() : d.el.pause();
    }

    function cuePress(id) {
        const d = D[id];
        if (!d.el || !d.el.src) return;
        if (!d.el.paused) {
            seek(id, d.cuePoint);
            if (app().setDeckPlaying) app().setDeckPlaying(id, false); else d.el.pause();
        } else {
            d.cuePoint = snapBeat(id, d.el.currentTime);
            seek(id, d.cuePoint);
        }
    }

    function seek(id, t) {
        const d = D[id];
        if (!d.el || !d.el.src) return;
        const dur = d.el.duration || (d.info && d.info.duration) || 0;
        d.el.currentTime = clamp(t, 0, dur ? dur - 0.05 : t);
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
        if (!D[slave].el || !D[master].el) return;
        const unit = bars ? 4 : 1;
        const pm = beatPos(master) / unit;
        const ps = beatPos(slave) / unit;
        const diff = wrapHalf(pm - ps) * unit; // en beats
        seek(slave, D[slave].el.currentTime + diff * deckGrid(slave).beat);
    }

    function toggleSync(id) {
        const d = D[id];
        d.sync = !d.sync;
        if (d.sync) {
            cancelGlide(id);
            if (!matchTempo(id, other(id))) { d.sync = false; }
            else if (isPlaying(other(id)) && isPlaying(id)) alignPhase(id, other(id));
        } else {
            restoreRate(id);
        }
        updateButtons();
    }

    function restoreRate(id) {
        const d = D[id];
        if (d.el) d.el.playbackRate = baseRate(id);
    }

    // Corrección continua de fase mientras SYNC está activo (o durante el automix)
    function followTick(id) {
        const d = D[id], m = other(id);
        if (!d.sync || d.nudge || !isPlaying(id) || !isPlaying(m) || !D[m].track) return;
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
        const corr = Math.abs(e) < 0.004 ? 0 : clamp(e * 0.9, -0.025, 0.025);
        const rate = baseRate(id) * (1 + corr);
        if (Math.abs(d.el.playbackRate - rate) > 0.0002) d.el.playbackRate = rate;
    }

    // Vuelta gradual al tempo original del tema (después de un automix sincronizado)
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

    // ---- Nudge (pitch bend momentáneo) ----
    function nudgeStart(id, dir) {
        const d = D[id];
        if (!d.el) return;
        d.nudge = dir;
        d.el.playbackRate = baseRate(id) * (1 + 0.04 * dir);
        if (!isPlaying(id)) seek(id, d.el.currentTime + dir * 0.01); // parado: micro-desplazamiento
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
        if (!d.el || !d.el.src) return;
        const existing = d.cues.find(c => c.slot === slot);
        if (erase) {
            if (!existing) return;
            d.cues = d.cues.filter(c => c.slot !== slot);
        } else if (existing) {
            seek(id, existing.time);
            if (d.loop && (existing.time < d.loop.start || existing.time > d.loop.end)) d.loop = null;
            return;
        } else {
            d.cues.push({ slot, time: snapBeat(id, d.el.currentTime), color: CUE_COLORS[slot] });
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

    // ---- Loops ----
    function loopBars(id, bars) {
        const d = D[id];
        if (!d.el || !d.el.src) return;
        if (d.loop && d.loop.bars === bars) { d.loop = null; updateButtons(); return; }
        const g = deckGrid(id);
        const t = d.el.currentTime;
        const start = d.loop ? d.loop.start : snapBeat(id, t, 'floor');
        d.loop = { start, end: start + bars * g.bar, bars };
        updateButtons();
    }
    function loopExit(id) { D[id].loop = null; updateButtons(); }
    function loopResize(id, factor) {
        const d = D[id];
        if (!d.loop) return;
        const bars = clamp(d.loop.bars * factor, 0.25, 64);
        d.loop = { start: d.loop.start, end: d.loop.start + bars * deckGrid(id).bar, bars };
        updateButtons();
    }
    function loopTick(id) {
        const d = D[id];
        if (!d.loop || !d.el) return;
        const t = d.el.currentTime;
        if (t >= d.loop.end - 0.004) {
            const len = d.loop.end - d.loop.start;
            d.el.currentTime = d.loop.start + Math.max(0, (t - d.loop.end) % len);
        }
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

    function drawZoom(d) {
        const c = d.ui.zoom;
        if (!c) return;
        sizeCanvas(c);
        const ctx = c.getContext('2d');
        const w = c.width, h = c.height;
        const dpr = window.devicePixelRatio || 1;
        ctx.clearRect(0, 0, w, h);
        const span = ZOOMS[zoomIdx];
        const t = d.el && d.el.src ? d.el.currentTime : 0;
        const pxPerSec = w / span;
        const t0 = t - span / 2;
        const xOf = tt => (tt - t0) * pxPerSec;

        if (!d.track || !d.el || !d.el.src) {
            label(ctx, w, h, dpr, `DECK ${d.id} · sin tema`);
            return;
        }
        // Loop
        if (d.loop) {
            ctx.fillStyle = 'rgba(34,197,94,0.16)';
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
        if (!dur || !d.el || !d.el.src) return;
        const x = (d.el.currentTime / dur) * w;
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(0, 0, x, h);
        const xOf = tt => (tt / dur) * w;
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
    function btn(html, cls, title, midiId, midiLabel) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `mx-btn ${cls}`;
        b.innerHTML = html;
        if (title) b.title = title;
        if (midiId) {
            b.dataset.midiId = midiId;
            if (window.djMidi) window.djMidi.register(midiId, { label: midiLabel || title, type: 'button', press: () => b.dispatchEvent(new MouseEvent('click')) });
        }
        return b;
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
                <button type="button" class="mx-btn dk-q" id="dk-quantize" title="Quantize: cues, loops y hot cues se ajustan al beat">Q</button>
                <span class="dk-sep"></span>
                <span class="dk-tool-title">AUTOMIX</span>
                <label class="dk-inline" title="Duración de la mezcla automática">
                    <select id="dk-mix-bars">
                        <option value="1">1 compás</option><option value="2">2 compases</option>
                        <option value="4">4 compases</option><option value="8">8 compases</option>
                        <option value="16">16 compases</option><option value="32">32 compases</option>
                    </select>
                </label>
                <button type="button" class="mx-btn" id="dk-auto-sync" title="Igualar tempo y fase del tema entrante">SYNC</button>
                <button type="button" class="mx-btn" id="dk-bass-swap" title="Intercambio de graves a mitad de la mezcla">BASS SWAP</button>
                <button type="button" class="mx-btn" id="dk-tempo-return" title="Después de la mezcla, volver de a poco al tempo original del tema">TEMPO ORIG.</button>
                <span class="dk-sep"></span>
                <button type="button" class="mx-btn" id="btn-midi-learn" title="Asignar controles de pantalla a tu controlador MIDI"><i class="fa-solid fa-plug"></i> MIDI LEARN</button>
                <button type="button" class="mx-btn" id="btn-midi-clear" title="Borrar asignaciones MIDI aprendidas"><i class="fa-solid fa-eraser"></i></button>
                <span class="dk-midi-status" id="midi-learn-status"></span>
                <span class="dk-flash" id="dk-flash"></span>
            </div>
            <div class="dk-wave-row dk-wave-a"><span class="dk-wave-tag">A</span><canvas class="dk-zoom" data-deck="A"></canvas></div>
            <div class="dk-wave-row dk-wave-b"><span class="dk-wave-tag">B</span><canvas class="dk-zoom" data-deck="B"></canvas></div>`;
        host.insertBefore(wrap, host.firstChild);

        ['A', 'B'].forEach(id => {
            const c = wrap.querySelector(`.dk-zoom[data-deck="${id}"]`);
            D[id].ui.zoom = c;
            // Arrastrar = desplazarse por el tema; rueda = zoom
            let drag = null;
            c.addEventListener('pointerdown', e => {
                if (!D[id].el || !D[id].el.src) return;
                drag = { x: e.clientX, t: D[id].el.currentTime };
                c.setPointerCapture(e.pointerId);
            });
            c.addEventListener('pointermove', e => {
                if (!drag) return;
                const span = ZOOMS[zoomIdx];
                seek(id, drag.t - ((e.clientX - drag.x) / c.clientWidth) * span);
            });
            c.addEventListener('pointerup', () => { drag = null; });
            c.addEventListener('pointercancel', () => { drag = null; });
            c.addEventListener('wheel', e => { e.preventDefault(); setZoom(zoomIdx + (e.deltaY > 0 ? 1 : -1)); }, { passive: false });
        });

        wrap.querySelector('#dk-zoom-in').addEventListener('click', () => setZoom(zoomIdx - 1));
        wrap.querySelector('#dk-zoom-out').addEventListener('click', () => setZoom(zoomIdx + 1));
        const qBtn = wrap.querySelector('#dk-quantize');
        qBtn.addEventListener('click', () => {
            quantize = !quantize;
            localStorage.setItem('dj_palooza_quantize', quantize ? '1' : '0');
            updateButtons();
        });

        // Opciones del automix (las usa app.js)
        const prefs = automixPrefs();
        const bars = wrap.querySelector('#dk-mix-bars');
        bars.value = String(prefs.bars);
        bars.addEventListener('change', () => saveAutomix({ bars: parseInt(bars.value) }));
        [['#dk-auto-sync', 'sync'], ['#dk-bass-swap', 'bassSwap'], ['#dk-tempo-return', 'tempoReturn']].forEach(([sel, key]) => {
            const b = wrap.querySelector(sel);
            b.addEventListener('click', () => { saveAutomix({ [key]: !automixPrefs()[key] }); updateButtons(); });
        });

        wrap.querySelector('#btn-midi-learn').addEventListener('click', () => window.djMidi && window.djMidi.setLearning(!window.djMidi.isLearning()));
        wrap.querySelector('#btn-midi-clear').addEventListener('click', () => window.djMidi && window.djMidi.clearAll());
        setZoom(zoomIdx);
    }

    function setZoom(i) {
        zoomIdx = clamp(i, 0, ZOOMS.length - 1);
        localStorage.setItem('dj_palooza_zoom', zoomIdx);
        const el = document.getElementById('dk-zoom-val');
        if (el) el.textContent = `${ZOOMS[zoomIdx]}s`;
    }

    const AUTOMIX_KEY = 'dj_palooza_automix';
    function automixPrefs() {
        let p = {};
        try { p = JSON.parse(localStorage.getItem(AUTOMIX_KEY) || '{}'); } catch (e) { p = {}; }
        // Por defecto: 1 compás, como el export MP3 original de dj-palooza
        return Object.assign({ bars: 1, sync: true, bassSwap: false, tempoReturn: true }, p);
    }
    function saveAutomix(patch) {
        localStorage.setItem(AUTOMIX_KEY, JSON.stringify(Object.assign(automixPrefs(), patch)));
    }

    function buildDeckControls(id) {
        const parts = window.djMixerParts;
        if (!parts) return;
        const strip = parts.strips[id];
        const d = D[id];

        // Tonalidad y tiempos en la cabecera
        const keyEl = document.createElement('span');
        keyEl.className = 'mx-deck-key';
        keyEl.title = 'Tonalidad (Camelot). Con keylock apagado refleja el cambio de pitch';
        strip.head.insertBefore(keyEl, strip.head.querySelector('.mx-deck-bpm'));
        d.ui.key = keyEl;

        // Vista general del tema
        const ov = document.createElement('div');
        ov.className = 'dk-overview-wrap';
        ov.innerHTML = `<canvas class="dk-overview"></canvas>
            <span class="dk-time dk-elapsed">00:00.0</span><span class="dk-time dk-remain">-00:00.0</span>`;
        strip.el.insertBefore(ov, strip.body);
        d.ui.overview = ov.querySelector('canvas');
        d.ui.elapsed = ov.querySelector('.dk-elapsed');
        d.ui.remain = ov.querySelector('.dk-remain');
        d.ui.overview.addEventListener('pointerdown', e => {
            const dur = (d.el && d.el.duration) || 0;
            if (!dur) return;
            const r = d.ui.overview.getBoundingClientRect();
            seek(id, ((e.clientX - r.left) / r.width) * dur);
        });

        // Columna de transporte (lado de afuera)
        const col = document.createElement('div');
        col.className = 'mx-col dk-transport';
        const play = btn('<i class="fa-solid fa-play"></i>', 'dk-play', `Play/pausa deck ${id}`, `${id}.play`, `Deck ${id} · Play/Pausa`);
        const cue = btn('CUE', 'dk-cue', 'Parado: marca el punto de cue · Sonando: vuelve al cue y pausa', `${id}.cue`, `Deck ${id} · Cue`);
        const sync = btn('SYNC', 'dk-sync', 'Igualar tempo y fase con el otro deck', `${id}.sync`, `Deck ${id} · Sync`);
        const nl = btn('<i class="fa-solid fa-backward"></i>', 'dk-nudge', 'Frenar (mantener apretado)');
        const nr = btn('<i class="fa-solid fa-forward"></i>', 'dk-nudge', 'Acelerar (mantener apretado)');
        play.addEventListener('click', () => togglePlay(id));
        cue.addEventListener('click', () => cuePress(id));
        sync.addEventListener('click', () => toggleSync(id));
        [[nl, -1], [nr, 1]].forEach(([b, dir]) => {
            b.addEventListener('pointerdown', () => nudgeStart(id, dir));
            ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => nudgeEnd(id)));
        });
        const row1 = document.createElement('div'); row1.className = 'dk-row';
        row1.append(cue, play);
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
            l.addEventListener('click', () => loopBars(id, b));
            loops.appendChild(l);
        });
        const half = btn('½', 'dk-loop-op', 'Loop a la mitad', `${id}.loop.half`, `Deck ${id} · Loop ½`);
        const dbl = btn('×2', 'dk-loop-op', 'Loop al doble', `${id}.loop.double`, `Deck ${id} · Loop ×2`);
        const exit = btn('EXIT', 'dk-loop-op dk-loop-exit', 'Salir del loop', `${id}.loop.exit`, `Deck ${id} · Salir del loop`);
        half.addEventListener('click', () => loopResize(id, 0.5));
        dbl.addEventListener('click', () => loopResize(id, 2));
        exit.addEventListener('click', () => loopExit(id));
        loops.append(half, dbl, exit);

        col.append(row1, row2, pads, loops);
        if (id === 'A') strip.body.insertBefore(col, strip.body.firstChild);
        else strip.body.appendChild(col);
        Object.assign(d.ui, { play, cue, sync, pads, loops });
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
            d.ui.play.innerHTML = playing ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
            d.ui.sync.classList.toggle('active', d.sync);
            Array.from(d.ui.loops.querySelectorAll('.dk-loop')).forEach(l =>
                l.classList.toggle('active', !!d.loop && d.loop.bars === parseFloat(l.dataset.bars)));
            const ex = d.ui.loops.querySelector('.dk-loop-exit');
            if (ex) ex.classList.toggle('active', !!d.loop);
        });
        const q = document.getElementById('dk-quantize');
        if (q) q.classList.toggle('active', quantize);
        const p = automixPrefs();
        [['dk-auto-sync', p.sync], ['dk-bass-swap', p.bassSwap], ['dk-tempo-return', p.tempoReturn]].forEach(([elId, on]) => {
            const el = document.getElementById(elId);
            if (el) el.classList.toggle('active', !!on);
        });
    }

    // Tonalidad con el desplazamiento del pitch (keylock apagado)
    function shiftedCamelot(cam, semis) {
        const m = /(\d{1,2})\s*([AB])/i.exec(cam || '');
        if (!m) return cam || '';
        const n = ((parseInt(m[1]) - 1 + semis * 7) % 12 + 12) % 12 + 1;
        return `${n}${m[2].toUpperCase()}`;
    }

    const fmt = s => {
        if (!isFinite(s) || s < 0) s = 0;
        const m = Math.floor(s / 60), sec = s - m * 60;
        return `${String(m).padStart(2, '0')}:${sec.toFixed(1).padStart(4, '0')}`;
    };

    function updateInfo(d) {
        if (!d.ui.key) return;
        const info = d.info || (d.libId && window.djLibrary && window.djLibrary.get(d.libId)) || {};
        const cam = info.camelot || '';
        let txt = cam || (d.track && d.track.key) || '';
        const ed = engine.ready && engine.deck(d.id);
        if (cam && ed && !ed.state.keylock) {
            const semis = Math.round(12 * Math.log2(ed.getRate()));
            if (semis) txt = `${shiftedCamelot(cam, semis)}*`;
        }
        if (d.ui.key.textContent !== txt) d.ui.key.textContent = txt;
        const dur = (d.el && d.el.duration) || 0;
        const t = d.el && d.el.src ? d.el.currentTime : 0;
        d.ui.elapsed.textContent = fmt(t);
        d.ui.remain.textContent = '-' + fmt(dur - t);
        d.ui.remain.classList.toggle('warn', dur > 0 && dur - t < 30 && isPlaying(d.id));
    }

    // -------------------------------------------------------------------------
    // Bucle principal
    // -------------------------------------------------------------------------
    let lastBtnUpdate = 0, playingSince = { A: 0, B: 0 };

    function tick(now) {
        requestAnimationFrame(tick);
        ['A', 'B'].forEach(id => {
            const d = D[id];
            if (!d.el) return;
            loopTick(id);
            followTick(id);
            playingSince[id] = isPlaying(id) ? (playingSince[id] || now) : 0;
        });

        // Si el deck en espera quedó sonando solo, pasa a ser el deck activo
        const st = app().state ? app().state() : null;
        if (st && !st.isTransitioning) {
            const idle = other(st.activeDeck);
            if (isPlaying(idle) && !isPlaying(st.activeDeck) && now - playingSince[idle] > 400 && app().promoteDeck) {
                app().promoteDeck(idle);
            }
        }

        if (!document.body.classList.contains('mixer-open')) return;
        ['A', 'B'].forEach(id => { drawZoom(D[id]); drawOverview(D[id]); updateInfo(D[id]); });
        if (now - lastBtnUpdate > 150) { updateButtons(); lastBtnUpdate = now; }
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
        const map = { z: () => cuePress('A'), x: () => togglePlay('A'), n: () => cuePress('B'), b: () => togglePlay('B'),
            q: () => document.getElementById('dk-quantize').click() };
        const digit = e.code.match(/^Digit([1-8])$/);
        if (digit) { hotCue(e.shiftKey ? 'B' : 'A', parseInt(digit[1]) - 1, false); e.preventDefault(); return; }
        if (map[k]) { map[k](); e.preventDefault(); }
    }

    function init() {
        D.A.el = document.getElementById('local-player-a');
        D.B.el = document.getElementById('local-player-b');
        ['A', 'B'].forEach(id => {
            const el = D[id].el;
            if (!el) return;
            el.addEventListener('loadedmetadata', () => onSourceLoaded(id));
            el.addEventListener('play', updateButtons);
            el.addEventListener('pause', updateButtons);
        });
        const host = document.getElementById('mixer-panel');
        if (host) buildWaves(host);
        buildDeckControls('A');
        buildDeckControls('B');
        document.addEventListener('keydown', keys);
        updateButtons();
        requestAnimationFrame(tick);
    }

    window.djDecks = {
        D, barTimeFor, gridFor, deckGrid, effectiveBpm, matchTempo, alignPhase, seek,
        setSync(id, on) { if (D[id].sync !== !!on) toggleSync(id); },
        glideToNative, cancelGlide, automixPrefs, flash, libIdFor, snapBeat,
        refresh(id) { onSourceLoaded(id); },
        invalidate(libId) { analysisCache.delete(libId); ['A', 'B'].forEach(id => { if (D[id].libId === libId) loadAnalysis(D[id]); }); }
    };
    document.addEventListener('DOMContentLoaded', init);
})();
