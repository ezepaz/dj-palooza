// =============================================================================
// DJ PALOOZA — Tablero de bajo en vivo
// -----------------------------------------------------------------------------
// Tablatura real del bajo de cada tema (transcripta por bass.py) que corre
// sincronizada al beat del deck que está sonando, con:
//   · tonalidad, relativa, escala y pentatónica (Do Re Mi o C D E)
//   · acorde actual y el que viene (con cuenta regresiva en beats)
//   · sección (INTRO / GROOVE / BREAK / SUBIDA / DROP) y cuántos compases faltan
//   · mástil con dónde tocar ahora, riff de la sección y próximo tema
//   · MODO BAJO (saca el bajo original) y SOLO BAJO (para estudiarlo)
//   · hoja de bajo para imprimir
// La digitación (cuerda/traste) se calcula acá para bajo de 4 o 5 cuerdas.
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const decks = () => window.djDecks;
    const app = () => window.djApp || {};
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    const PREFS_KEY = 'dj_palooza_bass_prefs';
    const prefs = Object.assign({ strings: 4, names: 'latin', size: 1, ahead: 3, follow: 'auto', board: true },
        (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch (e) { return {}; } })());
    const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

    // ---- Teoría ----
    const LATIN_SHARP = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
    const LATIN_FLAT = ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Sol♭', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
    const EN_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    const EN_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
    const CAMELOT_MAJOR = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B'];
    const CAMELOT_MINOR = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A'];
    const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
    const PENTA_MAJOR = [0, 2, 4, 7, 9], PENTA_MINOR = [0, 3, 5, 7, 10];
    const TUNINGS = { 4: [28, 33, 38, 43], 5: [23, 28, 33, 38, 43] };  // E A D G (+B grave)
    const STRING_NAMES = { 4: ['E', 'A', 'D', 'G'], 5: ['B', 'E', 'A', 'D', 'G'] };
    const MAX_FRET = 17;
    const SECTION_COLORS = { INTRO: '#64748b', GROOVE: '#22c55e', BREAK: '#3b82f6', SUBIDA: '#f59e0b', DROP: '#ef4444', OUTRO: '#64748b' };
    const COLORS = { root: '#fb923c', chord: '#facc15', scale: '#e2e8f0', out: '#c084fc' };

    function keyFromCamelot(c) {
        const m = /(\d{1,2})\s*([ABab])/.exec(c || '');
        if (!m) return null;
        const cam = `${parseInt(m[1])}${m[2].toUpperCase()}`;
        const minor = cam.endsWith('A');
        const pc = (minor ? CAMELOT_MINOR : CAMELOT_MAJOR).indexOf(cam);
        return pc < 0 ? null : { pc, minor, camelot: cam };
    }
    // Tonalidad escrita tipo "Am (8m)" o "F#" cuando no hay Camelot
    function keyFromText(k) {
        const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*(m(?!aj)|min)?/.exec(k || '');
        if (!m) return null;
        const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
        const acc = /[#♯]/.test(m[2]) ? 1 : /[b♭]/.test(m[2]) ? -1 : 0;
        const pc = (base + acc + 12) % 12;
        const minor = !!m[3];
        return { pc, minor, camelot: (minor ? CAMELOT_MINOR : CAMELOT_MAJOR)[pc] };
    }
    function transposeKey(k, semis) {
        if (!k || !semis) return k;
        const pc = ((k.pc + semis) % 12 + 12) % 12;
        return { pc, minor: k.minor, camelot: (k.minor ? CAMELOT_MINOR : CAMELOT_MAJOR)[pc] };
    }
    // Bemoles en las tonalidades con bemoles en la armadura (Fa, Si♭, Mi♭… y sus relativas)
    function useFlats(k) {
        if (!k) return false;
        const maj = k.minor ? (k.pc + 3) % 12 : k.pc;
        return [5, 10, 3, 8, 1, 6].includes(maj);
    }
    function pcName(pc, k, style = prefs.names) {
        pc = ((pc % 12) + 12) % 12;
        const flats = useFlats(k);
        if (style === 'en') return (flats ? EN_FLAT : EN_SHARP)[pc];
        return (flats ? LATIN_FLAT : LATIN_SHARP)[pc];
    }
    function bothNames(pc, k) { return `${pcName(pc, k, 'latin')} (${pcName(pc, k, 'en')})`; }
    function scalePcs(k) { return (k.minor ? MINOR : MAJOR).map(i => (k.pc + i) % 12); }
    function pentaPcs(k) { return (k.minor ? PENTA_MINOR : PENTA_MAJOR).map(i => (k.pc + i) % 12); }
    function parseChord(name) {
        const m = /^([A-G])([#b♯♭]?)(m?)/.exec(name || '');
        if (!m) return null;
        const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
        const acc = /[#♯]/.test(m[2]) ? 1 : /[b♭]/.test(m[2]) ? -1 : 0;
        const pc = (base + acc + 12) % 12;
        const minor = m[3] === 'm';
        return { pc, minor, tones: [pc, (pc + (minor ? 3 : 4)) % 12, (pc + 7) % 12] };
    }
    function chordLabel(ch, k) {
        if (!ch) return '—';
        const n = pcName(ch.pc, k);
        return prefs.names === 'en' ? `${n}${ch.minor ? 'm' : ''}` : `${n}${ch.minor ? 'm' : ''}`;
    }
    function transposeChord(ch, semis) {
        if (!ch || !semis) return ch;
        const pc = ((ch.pc + semis) % 12 + 12) % 12;
        return { pc, minor: ch.minor, tones: [pc, (pc + (ch.minor ? 3 : 4)) % 12, (pc + 7) % 12] };
    }

    // ---- Digitación: camino de menor esfuerzo por el mástil (Viterbi) ----
    function fingering(notes, nStrings) {
        const open = TUNINGS[nStrings] || TUNINGS[4];
        const lo = open[0], hi = open[open.length - 1] + MAX_FRET;
        const cands = notes.map(n => {
            let m = n[1];
            let oct = 0;
            while (m < lo) { m += 12; oct++; }
            while (m > hi) { m -= 12; oct--; }
            const c = [];
            for (let s = 0; s < open.length; s++) {
                const f = m - open[s];
                if (f >= 0 && f <= MAX_FRET) c.push({ s, f, m, oct });
            }
            return c;
        });
        const local = c => 0.03 * c.f + (c.f > 12 ? 0.6 : 0) + (c.f === 0 ? 0.05 : 0);
        const trans = (a, b, gap) => {
            if (a.s === b.s && a.f === b.f) return 0;
            let cost;
            if (a.f === 0 || b.f === 0) cost = 0.35 + 0.15 * Math.abs(a.s - b.s);
            else {
                const df = Math.abs(b.f - a.f);
                cost = 0.12 * df + (df > 4 ? 0.7 * (df - 4) : 0) + 0.18 * Math.abs(b.s - a.s);
            }
            return gap > 0.6 ? cost * 0.4 : cost;
        };
        const N = notes.length;
        if (!N) return [];
        let prev = cands[0].map(c => ({ cost: local(c), back: -1 }));
        const backs = [prev];
        for (let i = 1; i < N; i++) {
            const gap = notes[i][0] - (notes[i - 1][0] + notes[i - 1][2]);
            const cur = cands[i].map(c => {
                let best = Infinity, bi = 0;
                cands[i - 1].forEach((p, j) => {
                    const v = prev[j].cost + trans(p, c, gap);
                    if (v < best) { best = v; bi = j; }
                });
                return { cost: best + local(c), back: bi };
            });
            backs.push(cur);
            prev = cur;
        }
        const out = new Array(N);
        let j = prev.reduce((bi, v, i, a) => (v.cost < a[bi].cost ? i : bi), 0);
        for (let i = N - 1; i >= 0; i--) {
            out[i] = cands[i][j];
            j = backs[i][j].back;
        }
        return out;
    }

    // ---- Datos por tema ----
    const store = new Map(); // libId -> { status, data, info, fing: {4: [...], 5: [...]} }
    async function load(libId, force = false) {
        if (!libId) return null;
        let e = store.get(libId);
        if (e && !force && (e.status === 'ready' || e.status === 'loading')) return e;
        if (e && !force && e.status !== 'ready' && performance.now() - e.at < 15000) return e;
        e = { status: 'loading', at: performance.now(), data: null, fing: {} };
        store.set(libId, e);
        try {
            const res = await fetch(`api/track/${encodeURIComponent(libId)}/bass`);
            const b = await res.json();
            e.info = b;
            e.data = b && b.ready ? b.data : null;
            e.status = e.data ? 'ready' : (b && b.error ? 'error' : 'pending');
            e.error = b && b.error;
        } catch (err) {
            e.status = 'error';
            e.error = String(err.message || err);
        }
        e.at = performance.now();
        if (e.status === 'ready' && decks()) decks().invalidate && null;
        return e;
    }
    function cached(libId) { const e = store.get(libId); return e && e.status === 'ready' ? e : null; }
    function fingFor(e) {
        if (!e.fing[prefs.strings]) e.fing[prefs.strings] = fingering(e.data.notes || [], prefs.strings);
        return e.fing[prefs.strings];
    }
    async function requestAnalysis(libId) {
        if (!libId) return;
        await fetch('api/bass', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [libId], force: true, front: true }) });
        const e = store.get(libId);
        if (e) { e.status = 'pending'; e.at = 0; }
        flash('Tablatura en cola: se calcula en segundo plano');
    }

    // Primer índice con t+dur >= t (búsqueda binaria sobre inicios)
    function firstFrom(arr, t, key = 0) {
        let lo = 0, hi = arr.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m][key] < t) lo = m + 1; else hi = m; }
        return lo;
    }
    function segAt(list, t) {
        if (!list) return -1;
        for (let i = 0; i < list.length; i++) if (t >= list[i][0] && t < list[i][1]) return i;
        return -1;
    }

    // -------------------------------------------------------------------------
    // Qué deck seguir
    // -------------------------------------------------------------------------
    function focusDeck() {
        const D = decks();
        if (!D) return 'A';
        if (prefs.follow === 'A' || prefs.follow === 'B') return prefs.follow;
        const st = app().state ? app().state() : { activeDeck: 'A' };
        const pilot = window.djPilot && window.djPilot.focus ? window.djPilot.focus() : null;
        if (pilot) return pilot;
        // Sin piloto: el deck que más se escucha
        if (engine.ready && D.isPlaying('A') && D.isPlaying('B')) {
            const [ga, gb] = engine.crossfaderGains();
            const a = ga * engine.deck('A').state.fader, b = gb * engine.deck('B').state.fader;
            return a >= b ? 'A' : 'B';
        }
        if (D.isPlaying('A') && !D.isPlaying('B')) return 'A';
        if (D.isPlaying('B') && !D.isPlaying('A')) return 'B';
        return st.activeDeck || 'A';
    }

    // -------------------------------------------------------------------------
    // Interfaz
    // -------------------------------------------------------------------------
    let ui = null;
    function build() {
        const host = document.getElementById('bass-hud');
        if (!host) return;
        host.innerHTML = `
            <div class="bh-top">
                <div class="bh-keybox">
                    <div class="bh-key-main" id="bh-key">—</div>
                    <div class="bh-key-sub" id="bh-key-sub"></div>
                </div>
                <div class="bh-scales">
                    <div><span class="bh-lbl">ESCALA</span> <span id="bh-scale"></span></div>
                    <div><span class="bh-lbl">PENTATÓNICA</span> <span id="bh-penta"></span></div>
                </div>
                <div class="bh-chordbox">
                    <span class="bh-lbl">ACORDE</span>
                    <span class="bh-chord-now" id="bh-chord">—</span>
                    <span class="bh-chord-tones" id="bh-chord-tones"></span>
                    <span class="bh-chord-next" id="bh-chord-next"></span>
                </div>
                <div class="bh-posbox">
                    <div class="bh-section" id="bh-section"></div>
                    <div class="bh-bar"><span id="bh-bar">—</span> <span class="bh-dots" id="bh-dots"></span></div>
                </div>
            </div>
            <div class="bh-toolbar">
                <span class="bh-deck" id="bh-deck">DECK A</span>
                <span class="bh-title" id="bh-title"></span>
                <span class="bh-flash" id="bh-flash"></span>
                <span class="bh-spacer"></span>
                <button type="button" class="bh-btn bh-bassmode" id="bh-bassmode" title="Saca el bajo original del tema (queda el bombo): tocás vos" data-midi-id="bass.mode"><i class="fa-solid fa-guitar"></i> MODO BAJO</button>
                <input type="range" id="bh-basslevel" min="0" max="100" value="0" title="Cuánto del bajo original queda en MODO BAJO">
                <button type="button" class="bh-btn" id="bh-solo" title="Escuchar solo el bajo del tema, para sacarlo de oído" data-midi-id="bass.solo">SOLO BAJO</button>
                <span class="bh-sep"></span>
                <button type="button" class="bh-btn" id="bh-follow" title="Qué deck sigue la tablatura">SIGUE: AUTO</button>
                <button type="button" class="bh-btn" id="bh-strings" title="Bajo de 4 o 5 cuerdas">4 CUERDAS</button>
                <button type="button" class="bh-btn" id="bh-names" title="Nombres de notas">DO RE MI</button>
                <button type="button" class="bh-btn" id="bh-ahead" title="Compases que se ven adelante">3 COMP.</button>
                <button type="button" class="bh-btn" id="bh-smaller" title="Achicar">A−</button>
                <button type="button" class="bh-btn" id="bh-bigger" title="Agrandar">A+</button>
                <button type="button" class="bh-btn" id="bh-board" title="Mostrar u ocultar el mástil">MÁSTIL</button>
                <button type="button" class="bh-btn" id="bh-print" title="Hoja de bajo del setlist para imprimir"><i class="fa-solid fa-print"></i></button>
            </div>
            <div class="bh-tab-wrap"><canvas id="bh-tab"></canvas><div class="bh-empty" id="bh-empty"></div></div>
            <div class="bh-bottom">
                <canvas id="bh-board-canvas"></canvas>
                <div class="bh-side">
                    <div class="bh-riff-head" id="bh-riff-head"></div>
                    <pre class="bh-riff" id="bh-riff"></pre>
                    <div class="bh-next" id="bh-next"></div>
                </div>
            </div>
            <div class="bh-legend">
                <span><i style="background:${COLORS.root}"></i> tónica del acorde</span>
                <span><i style="background:${COLORS.chord}"></i> nota del acorde</span>
                <span><i style="background:${COLORS.scale}"></i> de la escala</span>
                <span><i style="background:${COLORS.out}"></i> de paso (fuera de escala)</span>
            </div>`;
        const $ = id => host.querySelector('#' + id);
        ui = {
            host, tab: $('bh-tab'), board: $('bh-board-canvas'), empty: $('bh-empty'),
            key: $('bh-key'), keySub: $('bh-key-sub'), scale: $('bh-scale'), penta: $('bh-penta'),
            chord: $('bh-chord'), chordTones: $('bh-chord-tones'), chordNext: $('bh-chord-next'),
            section: $('bh-section'), bar: $('bh-bar'), dots: $('bh-dots'), deck: $('bh-deck'), title: $('bh-title'),
            riffHead: $('bh-riff-head'), riff: $('bh-riff'), next: $('bh-next'),
            bassMode: $('bh-bassmode'), bassLevel: $('bh-basslevel'), solo: $('bh-solo'),
            follow: $('bh-follow'), strings: $('bh-strings'), names: $('bh-names'), ahead: $('bh-ahead'), boardBtn: $('bh-board')
        };
        ui.bassMode.addEventListener('click', () => toggleBassMode());
        ui.solo.addEventListener('click', () => toggleSolo());
        ui.bassLevel.value = String(Math.round(engine.state.bassLevel * 100));
        ui.bassLevel.addEventListener('input', () => engine.setBassLevel(parseInt(ui.bassLevel.value) / 100));
        ui.follow.addEventListener('click', () => { prefs.follow = { auto: 'A', A: 'B', B: 'auto' }[prefs.follow] || 'auto'; savePrefs(); syncButtons(); });
        ui.strings.addEventListener('click', () => { prefs.strings = prefs.strings === 4 ? 5 : 4; savePrefs(); syncButtons(); });
        ui.names.addEventListener('click', () => { prefs.names = prefs.names === 'latin' ? 'en' : 'latin'; savePrefs(); syncButtons(); lastKeyKey = ''; });
        ui.ahead.addEventListener('click', () => { const opts = [2, 3, 4, 6, 8]; prefs.ahead = opts[(opts.indexOf(prefs.ahead) + 1) % opts.length]; savePrefs(); syncButtons(); });
        host.querySelector('#bh-smaller').addEventListener('click', () => { prefs.size = clamp(+(prefs.size - 0.1).toFixed(2), 0.6, 2); savePrefs(); });
        host.querySelector('#bh-bigger').addEventListener('click', () => { prefs.size = clamp(+(prefs.size + 0.1).toFixed(2), 0.6, 2); savePrefs(); });
        ui.boardBtn.addEventListener('click', () => { prefs.board = !prefs.board; savePrefs(); syncButtons(); });
        host.querySelector('#bh-print').addEventListener('click', () => printSheet());
        if (window.djMidi) {
            window.djMidi.register('bass.mode', { label: 'MODO BAJO (sacar el bajo original)', type: 'button', press: () => toggleBassMode() });
            window.djMidi.register('bass.solo', { label: 'SOLO BAJO', type: 'button', press: () => toggleSolo() });
        }
        engine.on('change', e => { if (e && (e.param === 'bassMode' || e.param === 'stems')) syncButtons(); });
        syncButtons();
        requestAnimationFrame(loop);
    }

    function toggleBassMode(on) {
        if (!engine.ready) { flash('Dale PLAY primero para activar el audio'); return; }
        const want = on === undefined ? engine.state.bassMode !== 'off' : !!on;
        engine.setBassMode(want ? 'off' : 'normal');
        const D = decks();
        const id = focusDeck();
        const ed = engine.deck(id);
        if (want && ed && !ed.stems.on) flash('Este tema todavía no tiene stems: se bajan los graves');
    }
    function toggleSolo() {
        if (!engine.ready) { flash('Dale PLAY primero para activar el audio'); return; }
        engine.setBassMode(engine.state.bassMode === 'solo' ? 'normal' : 'solo');
    }

    function syncButtons() {
        if (!ui) return;
        const m = engine.state.bassMode;
        ui.bassMode.classList.toggle('active', m === 'off');
        ui.solo.classList.toggle('active', m === 'solo');
        document.body.classList.toggle('bass-mode-on', m === 'off');
        const left = document.getElementById('btn-bass-mode');
        if (left) left.classList.toggle('active', m === 'off');
        ui.follow.textContent = `SIGUE: ${prefs.follow === 'auto' ? 'AUTO' : prefs.follow}`;
        ui.strings.textContent = `${prefs.strings} CUERDAS`;
        ui.names.textContent = prefs.names === 'latin' ? 'DO RE MI' : 'C D E';
        ui.ahead.textContent = `${prefs.ahead} COMP.`;
        ui.boardBtn.classList.toggle('active', prefs.board);
        ui.host.classList.toggle('no-board', !prefs.board);
    }

    function flash(text) {
        if (!ui) return;
        const el = ui.host.querySelector('#bh-flash');
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(flash.t);
        flash.t = setTimeout(() => el.classList.remove('show'), 4000);
    }

    // -------------------------------------------------------------------------
    // Estado del momento (lo usan el dibujo y la cabecera)
    // -------------------------------------------------------------------------
    function snapshot() {
        const D = decks();
        if (!D) return null;
        const id = focusDeck();
        const d = D.D[id];
        const track = d.track || (app().deckTrack ? app().deckTrack(id) : null);
        const libId = D.libIdFor(track);
        const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
        const e = libId ? store.get(libId) : null;
        if (libId && (!e || (e.status !== 'ready' && e.status !== 'loading' && performance.now() - e.at > 15000))) load(libId);
        const semis = D.semitoneShift(id);
        const baseKey = keyFromCamelot((lib && lib.camelot) || (e && e.data && e.data.camelot)) || keyFromText(track && track.key);
        const key = transposeKey(baseKey, semis);
        const grid = D.deckGrid(id);
        const t = D.hasTrack(id) ? D.pos(id) : 0;
        return { id, d, track, libId, lib, e: e && e.status === 'ready' ? e : null, entry: e, semis, key, grid, t, playing: D.isPlaying(id) };
    }

    // -------------------------------------------------------------------------
    // Dibujo de la tablatura
    // -------------------------------------------------------------------------
    function sizeCanvas(c) {
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(c.clientWidth * dpr));
        const h = Math.max(1, Math.round(c.clientHeight * dpr));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        return dpr;
    }

    function noteColor(midi, chord, key) {
        const pc = ((midi % 12) + 12) % 12;
        if (chord && pc === chord.pc) return COLORS.root;
        if (chord && chord.tones.includes(pc)) return COLORS.chord;
        if (key && scalePcs(key).includes(pc)) return COLORS.scale;
        return key ? COLORS.out : COLORS.scale;
    }

    function roundRect(ctx, x, y, w, h, r) {
        if (!(w > 0 && h > 0)) { ctx.beginPath(); return; }
        r = Math.max(0, Math.min(r, w / 2, h / 2));
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function drawTab(s) {
        const c = ui.tab;
        const dpr = sizeCanvas(c);
        const ctx = c.getContext('2d');
        const W = c.width, H = c.height;
        ctx.clearRect(0, 0, W, H);
        const nS = prefs.strings;
        const size = prefs.size;
        const head = Math.round(30 * dpr * size);
        const sp = Math.min((H - head - 14 * dpr) / (nS - 0.2), 46 * dpr * size);
        if (!(sp >= 6 * dpr)) return; // no hay lugar para dibujar las cuerdas (panel achicado)
        const top = head + sp * 0.4;
        const yOf = str => top + (nS - 1 - str) * sp;
        const g = s.grid;
        const playX = Math.round(W * 0.18);
        const ahead = prefs.ahead * g.bar;
        const pxPerSec = (W - playX) / ahead;
        const t0 = s.t - playX / pxPerSec, t1 = s.t + ahead;
        const xOf = tt => playX + (tt - s.t) * pxPerSec;

        // Fondo por compás (alternado) y líneas de beat
        const firstBeat = Math.floor((t0 - g.offset) / g.beat);
        const lastBeat = Math.ceil((t1 - g.offset) / g.beat);
        for (let k = firstBeat; k <= lastBeat; k++) {
            const x = xOf(g.offset + k * g.beat);
            const isBar = ((k % 4) + 4) % 4 === 0;
            const bar = Math.floor(k / 4) + 1;
            if (isBar && bar % 2 === 0) {
                ctx.fillStyle = 'rgba(255,255,255,0.025)';
                ctx.fillRect(x, top - sp * 0.5, 4 * g.beat * pxPerSec, (nS - 1) * sp + sp);
            }
            const phrase = isBar && ((bar - 1) % 16 + 16) % 16 === 0;
            ctx.strokeStyle = phrase ? 'rgba(250,204,21,0.55)' : isBar ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.08)';
            ctx.lineWidth = (phrase ? 2 : 1) * dpr;
            ctx.beginPath();
            ctx.moveTo(x, top - sp * 0.45);
            ctx.lineTo(x, yOf(0) + sp * 0.45);
            ctx.stroke();
            if (isBar && bar > 0) {
                ctx.fillStyle = phrase ? 'rgba(250,204,21,0.85)' : 'rgba(255,255,255,0.35)';
                ctx.font = `${10 * dpr * size}px JetBrains Mono, monospace`;
                ctx.fillText(String(bar), x + 3 * dpr, yOf(0) + sp * 0.45 + 11 * dpr * size);
            }
        }

        // Cuerdas
        for (let str = 0; str < nS; str++) {
            const y = yOf(str);
            ctx.strokeStyle = 'rgba(203,213,225,0.35)';
            ctx.lineWidth = (1 + (nS - 1 - str) * 0.35) * dpr;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
        }

        const data = s.e && s.e.data;
        const chordsAll = data ? data.chords : null;

        // Secciones y acordes (franja superior)
        if (data) {
            (data.sections || []).forEach(sec => {
                if (sec[1] < t0 || sec[0] > t1) return;
                const xa = Math.max(0, xOf(sec[0])), xb = Math.min(W, xOf(sec[1]));
                ctx.fillStyle = SECTION_COLORS[sec[2]] || '#64748b';
                ctx.globalAlpha = 0.9;
                ctx.fillRect(xa, 0, xb - xa, 4 * dpr);
                ctx.globalAlpha = 1;
                if (xOf(sec[0]) >= -2) {
                    ctx.font = `bold ${10 * dpr * size}px Montserrat, sans-serif`;
                    ctx.fillText(sec[2], xOf(sec[0]) + 4 * dpr, 15 * dpr * size);
                }
            });
            (chordsAll || []).forEach(ch => {
                if (ch[1] < t0 || ch[0] > t1) return;
                const p = transposeChord(parseChord(ch[2]), s.semis);
                if (!p) return;
                const x = Math.max(xOf(ch[0]), 0);
                const now = s.t >= ch[0] && s.t < ch[1];
                ctx.font = `bold ${15 * dpr * size}px Montserrat, sans-serif`;
                ctx.fillStyle = now ? COLORS.chord : 'rgba(250,204,21,0.55)';
                if (xOf(ch[0]) >= 0 || now) ctx.fillText(chordLabel(p, s.key), x + 4 * dpr, head - 6 * dpr);
                ctx.fillStyle = 'rgba(250,204,21,0.35)';
                ctx.fillRect(xOf(ch[0]), head - 3 * dpr, 2 * dpr, 4 * dpr);
            });
        }

        // Notas
        if (data && data.notes && data.notes.length) {
            const notes = data.notes;
            const fing = fingFor(s.e);
            let i = Math.max(0, firstFrom(notes, t0 - 4) - 1);
            const noteH = sp * 0.66;
            const fontPx = Math.round(Math.min(sp * 0.56, 22 * dpr * size));
            ctx.font = `bold ${fontPx}px JetBrains Mono, monospace`;
            ctx.textBaseline = 'middle';
            let ci = 0;
            for (; i < notes.length; i++) {
                const n = notes[i];
                if (n[0] > t1) break;
                if (n[0] + n[2] < t0) continue;
                const pos = fing[i];
                if (!pos) continue;
                const midi = pos.m + s.semis;
                // acorde de ese momento
                while (chordsAll && ci < chordsAll.length - 1 && chordsAll[ci][1] <= n[0]) ci++;
                const chord = chordsAll && chordsAll[ci] && n[0] >= chordsAll[ci][0] ? transposeChord(parseChord(chordsAll[ci][2]), s.semis) : null;
                const color = noteColor(midi, chord, s.key);
                // Con transposición la cuerda/traste se recalcula de forma simple (misma cuerda si se puede)
                let str = pos.s, fret = pos.f + s.semis;
                if (fret < 0 || fret > MAX_FRET) {
                    const open = TUNINGS[nS];
                    const alt = open.map((o, k) => ({ k, f: midi - o })).filter(o => o.f >= 0 && o.f <= MAX_FRET);
                    if (!alt.length) continue;
                    ({ k: str, f: fret } = alt.reduce((a, b) => Math.abs(b.k - pos.s) < Math.abs(a.k - pos.s) ? b : a));
                }
                const x0 = xOf(n[0]), x1 = xOf(n[0] + n[2]);
                const y = yOf(str);
                const label = String(fret);
                const tw = ctx.measureText(label).width + 10 * dpr;
                const wBox = Math.max(tw, x1 - x0 - 2 * dpr);
                const past = n[0] + n[2] < s.t;
                const sounding = s.t >= n[0] && s.t < n[0] + n[2];
                ctx.globalAlpha = past ? 0.28 : 1;
                // cola de duración
                ctx.fillStyle = color;
                ctx.globalAlpha *= 0.35;
                roundRect(ctx, x0, y - noteH * 0.22, wBox, noteH * 0.44, noteH * 0.2);
                ctx.fill();
                ctx.globalAlpha = past ? 0.3 : 1;
                // número de traste
                if (sounding) { ctx.shadowColor = color; ctx.shadowBlur = 16 * dpr; }
                ctx.fillStyle = '#0b1020';
                roundRect(ctx, x0, y - noteH / 2, tw, noteH, 6 * dpr);
                ctx.fill();
                ctx.lineWidth = (sounding ? 3 : 2) * dpr;
                ctx.strokeStyle = color;
                ctx.stroke();
                ctx.shadowBlur = 0;
                ctx.fillStyle = color;
                ctx.fillText(label, x0 + 5 * dpr, y + 1 * dpr);
                if (pos.oct > 0 && !past) {
                    ctx.font = `${9 * dpr}px Montserrat, sans-serif`;
                    ctx.fillText('8va', x0 + tw + 2 * dpr, y - noteH / 2);
                    ctx.font = `bold ${fontPx}px JetBrains Mono, monospace`;
                }
                ctx.globalAlpha = 1;
            }
            ctx.textBaseline = 'alphabetic';
        }

        // Nombres de las cuerdas
        ctx.font = `bold ${12 * dpr * size}px JetBrains Mono, monospace`;
        for (let str = 0; str < nS; str++) {
            ctx.fillStyle = 'rgba(15,23,42,0.85)';
            ctx.fillRect(0, yOf(str) - 9 * dpr * size, 20 * dpr * size, 18 * dpr * size);
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(STRING_NAMES[nS][str], 5 * dpr, yOf(str) + 4 * dpr * size);
        }

        // Cabezal con pulso de beat
        const b = (s.t - g.offset) / g.beat;
        const pulse = s.playing ? Math.max(0, 1 - (b - Math.floor(b)) * 3) : 0;
        ctx.fillStyle = `rgba(255,255,255,${0.55 + pulse * 0.45})`;
        ctx.fillRect(playX - dpr, top - sp * 0.6, 2 * dpr + pulse * 2 * dpr, (nS - 1) * sp + sp * 1.2);
    }

    // -------------------------------------------------------------------------
    // Mástil: dónde está cada nota de la escala y qué suena ahora
    // -------------------------------------------------------------------------
    function drawBoard(s, nowPos, nextPos, chord) {
        const c = ui.board;
        if (!prefs.board || !c.clientWidth) return;
        const dpr = sizeCanvas(c);
        const ctx = c.getContext('2d');
        const W = c.width, H = c.height;
        ctx.clearRect(0, 0, W, H);
        const nS = prefs.strings, frets = 15;
        const left = 26 * dpr, right = 8 * dpr, topY = 10 * dpr, botY = H - 16 * dpr;
        const fw = (W - left - right) / (frets + 0.6);
        const xF = f => left + (f === 0 ? fw * 0.3 : fw * (f + 0.1));
        const xWire = f => left + fw * (f + 0.6);
        const yS = str => topY + (nS - 1 - str) * ((botY - topY) / (nS - 1));
        // cejilla y trastes
        ctx.fillStyle = 'rgba(148,163,184,0.75)';
        ctx.fillRect(left + fw * 0.6 - 2 * dpr, topY - 4 * dpr, 3 * dpr, botY - topY + 8 * dpr);
        for (let f = 1; f <= frets; f++) {
            ctx.fillStyle = 'rgba(148,163,184,0.28)';
            ctx.fillRect(xWire(f), topY - 4 * dpr, 1.5 * dpr, botY - topY + 8 * dpr);
        }
        [3, 5, 7, 9, 15].forEach(f => { ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.beginPath(); ctx.arc(xF(f), (topY + botY) / 2, 4 * dpr, 0, 7); ctx.fill(); });
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.beginPath(); ctx.arc(xF(12), topY + (botY - topY) * 0.3, 4 * dpr, 0, 7); ctx.arc(xF(12), topY + (botY - topY) * 0.7, 4 * dpr, 0, 7); ctx.fill();
        ctx.font = `${9 * dpr}px JetBrains Mono, monospace`;
        [3, 5, 7, 9, 12, 15].forEach(f => { ctx.fillStyle = 'rgba(148,163,184,0.6)'; ctx.fillText(String(f), xF(f) - 4 * dpr, H - 3 * dpr); });
        for (let str = 0; str < nS; str++) {
            ctx.strokeStyle = 'rgba(203,213,225,0.45)';
            ctx.lineWidth = (1 + (nS - 1 - str) * 0.4) * dpr;
            ctx.beginPath(); ctx.moveTo(left, yS(str)); ctx.lineTo(W - right, yS(str)); ctx.stroke();
            ctx.fillStyle = '#94a3b8';
            ctx.font = `bold ${10 * dpr}px JetBrains Mono, monospace`;
            ctx.fillText(STRING_NAMES[nS][str], 6 * dpr, yS(str) + 4 * dpr);
        }
        if (!s.key) return;
        const scale = scalePcs(s.key);
        const open = TUNINGS[nS];
        const r = Math.min(8 * dpr, (botY - topY) / (nS - 1) * 0.36);
        for (let str = 0; str < nS; str++) {
            for (let f = 0; f <= frets; f++) {
                const pc = (open[str] + f) % 12;
                if (!scale.includes(pc)) continue;
                const isRoot = chord ? pc === chord.pc : pc === s.key.pc;
                const isChord = chord && chord.tones.includes(pc);
                ctx.fillStyle = isRoot ? COLORS.root : isChord ? COLORS.chord : 'rgba(226,232,240,0.35)';
                ctx.beginPath(); ctx.arc(xF(f), yS(str), isRoot || isChord ? r : r * 0.6, 0, 7); ctx.fill();
                if (isRoot || isChord) {
                    ctx.fillStyle = '#0b1020';
                    ctx.font = `bold ${Math.round(r * 1.05)}px Montserrat, sans-serif`;
                    const nm = pcName(pc, s.key);
                    ctx.fillText(nm.length > 3 ? nm.slice(0, 3) : nm, xF(f) - ctx.measureText(nm.length > 3 ? nm.slice(0, 3) : nm).width / 2, yS(str) + r * 0.38);
                }
            }
        }
        const ring = (p, color, w) => {
            if (!p) return;
            ctx.strokeStyle = color; ctx.lineWidth = w * dpr;
            ctx.beginPath(); ctx.arc(xF(clamp(p.f, 0, frets)), yS(p.s), r * 1.55, 0, 7); ctx.stroke();
        };
        ring(nextPos, 'rgba(255,255,255,0.55)', 2);
        ring(nowPos, '#ffffff', 3.5);
    }

    // -------------------------------------------------------------------------
    // Riff de la sección en tablatura de texto (también para la hoja impresa)
    // -------------------------------------------------------------------------
    function riffTab(riff, nS, semis = 0) {
        const open = TUNINGS[nS] || TUNINGS[4];
        const steps = riff.bars * 16;
        const fake = riff.steps.map(st => [st[0], st[1] + semis, st[2]]);
        const fing = fingering(fake.map(st => [st[0] * 0.1, st[1], st[2] * 0.1]), nS);
        const cols = Array.from({ length: nS }, () => new Array(steps).fill('-'));
        fake.forEach((st, i) => {
            const p = fing[i];
            if (!p || st[0] >= steps) return;
            cols[p.s][st[0]] = String(p.f);
        });
        const lines = [];
        for (let s2 = nS - 1; s2 >= 0; s2--) {
            let line = `${STRING_NAMES[nS][s2]}|`;
            for (let k = 0; k < steps; k++) {
                const v = cols[s2][k];
                line += v.length === 1 ? v + '-' : v;
                if (k % 16 === 15) line += '|';
                else if (k % 4 === 3) line += ' ';
            }
            lines.push(line);
        }
        return lines.join('\n');
    }

    // -------------------------------------------------------------------------
    // Cabecera y panel lateral
    // -------------------------------------------------------------------------
    let lastKeyKey = '', lastRiffKey = '', lastNextKey = '';
    function updateHeader(s) {
        const D = decks();
        const g = s.grid;
        const k = s.key;
        ui.deck.textContent = `DECK ${s.id}`;
        ui.deck.className = `bh-deck bh-deck-${s.id.toLowerCase()}`;
        const title = s.track ? `${s.track.title}${s.track.artist ? ' — ' + s.track.artist : ''}` : 'Sin tema';
        if (ui.title.textContent !== title) ui.title.textContent = title;

        const keyKey = `${k ? k.pc + ':' + k.minor : ''}|${prefs.names}|${s.semis}`;
        if (keyKey !== lastKeyKey) {
            lastKeyKey = keyKey;
            if (k) {
                const name = `${pcName(k.pc, k, 'latin')} ${k.minor ? 'menor' : 'mayor'}`;
                const relPc = k.minor ? (k.pc + 3) % 12 : (k.pc + 9) % 12;
                const rel = `${pcName(relPc, k, 'latin')} ${k.minor ? 'mayor' : 'menor'}`;
                ui.key.textContent = name;
                ui.keySub.innerHTML = `${pcName(k.pc, k, 'en')}${k.minor ? 'm' : ''} · ${k.camelot}${s.semis ? ` · <b>transpuesto ${s.semis > 0 ? '+' : ''}${s.semis}</b>` : ''} · relativa <b>${rel}</b>`;
                ui.scale.textContent = scalePcs(k).map(pc => pcName(pc, k)).join('  ');
                ui.penta.textContent = pentaPcs(k).map(pc => pcName(pc, k)).join('  ');
            } else {
                ui.key.textContent = 'Tonalidad ?';
                ui.keySub.textContent = 'Analizá el tema para saber la tonalidad';
                ui.scale.textContent = ''; ui.penta.textContent = '';
            }
        }

        const data = s.e && s.e.data;
        // Acorde actual / próximo
        let chordNow = null;
        if (data && data.chords) {
            const i = segAt(data.chords, s.t);
            const cur = i >= 0 ? data.chords[i] : null;
            chordNow = cur ? transposeChord(parseChord(cur[2]), s.semis) : null;
            const nx = i >= 0 ? data.chords[i + 1] : data.chords.find(c => c[0] > s.t);
            ui.chord.textContent = chordLabel(chordNow, k);
            ui.chordTones.textContent = chordNow ? chordNow.tones.map(pc => pcName(pc, k)).join(' · ') : '';
            if (nx) {
                const beats = Math.max(0, Math.ceil((nx[0] - s.t) / g.beat - 0.05));
                const p = transposeChord(parseChord(nx[2]), s.semis);
                ui.chordNext.innerHTML = `→ <b>${chordLabel(p, k)}</b> <small>${beats <= 8 ? `en ${beats} beat${beats === 1 ? '' : 's'}` : `en ${Math.round(beats / 4)} comp.`}</small>`;
            } else ui.chordNext.textContent = '';
        } else {
            ui.chord.textContent = '—'; ui.chordTones.textContent = ''; ui.chordNext.textContent = '';
        }

        // Sección y cuenta regresiva
        if (data && data.sections) {
            const i = segAt(data.sections, s.t);
            const sec = i >= 0 ? data.sections[i] : null;
            const nx = data.sections[i + 1];
            let html = sec ? `<span class="bh-sec" style="background:${SECTION_COLORS[sec[2]] || '#64748b'}">${sec[2]}</span>` : '';
            if (nx) {
                const bars = Math.max(0, Math.ceil((nx[0] - s.t) / g.bar - 0.02));
                html += ` <span class="bh-count${bars <= 2 ? ' soon' : ''}">${nx[2]} en <b>${bars}</b> comp.</span>`;
            } else if (sec) html += ' <span class="bh-count">hasta el final</span>';
            if (ui.section.innerHTML !== html) ui.section.innerHTML = html;
        } else if (ui.section.textContent !== '') ui.section.textContent = '';

        // Compás, frase de 16 y beats
        if (D && D.hasTrack(s.id)) {
            const bi = D.barInfo(s.id);
            const phraseBar = ((bi.bar - 1) % 16 + 16) % 16 + 1;
            const txt = `Compás ${bi.bar} · frase ${phraseBar}/16`;
            if (ui.bar.textContent !== txt) ui.bar.textContent = txt;
            const dots = [0, 1, 2, 3].map(i => `<i class="${i === bi.beat ? 'on' : ''}${i === 0 ? ' one' : ''}"></i>`).join('');
            if (ui.dots.innerHTML !== dots) ui.dots.innerHTML = dots;
        }

        // Riff de la sección
        const riff = data && data.riffs ? data.riffs.find(r => s.t >= r.start && s.t < r.end && r.coverage >= 0.4) : null;
        const riffKey = riff ? `${s.libId}:${riff.start}:${prefs.strings}:${s.semis}` : '';
        if (riffKey !== lastRiffKey) {
            lastRiffKey = riffKey;
            ui.riffHead.innerHTML = riff ? `RIFF · ${riff.label} <small>(${riff.bars} compás${riff.bars > 1 ? 'es' : ''}, se repite ${Math.round(riff.coverage * 100)}%)</small>` : '';
            ui.riff.textContent = riff ? riffTab(riff, prefs.strings, s.semis) : '';
        }

        // Próximo tema
        const nextInfo = nextTrackInfo(s);
        if (nextInfo.key !== lastNextKey) { lastNextKey = nextInfo.key; ui.next.innerHTML = nextInfo.html; }

        // Mensaje cuando no hay tablatura
        let empty = '';
        if (!s.track) empty = 'Cargá un tema en un deck para ver su tablatura';
        else if (!s.libId) empty = 'Este tema no está en la biblioteca: solo escala';
        else if (!s.e) {
            const st = s.entry ? s.entry.status : 'loading';
            empty = st === 'error' ? `No se pudo sacar el bajo: ${s.entry.error || ''} <button type="button" class="bh-btn" data-act="reanalyze">REINTENTAR</button>`
                : st === 'pending' ? 'Sacando el bajo de este tema… (en segundo plano) <button type="button" class="bh-btn" data-act="reanalyze">PRIORIZAR</button>'
                    : 'Cargando tablatura…';
        }
        if (ui.empty.dataset.msg !== empty) {
            ui.empty.dataset.msg = empty;
            ui.empty.innerHTML = empty;
            ui.empty.style.display = empty ? 'flex' : 'none';
            const b = ui.empty.querySelector('[data-act="reanalyze"]');
            if (b) b.addEventListener('click', () => requestAnalysis(s.libId));
        }
        return chordNow;
    }

    function nextTrackInfo(s) {
        const st = app().state ? app().state() : null;
        const sl = app().getSetlist ? app().getSetlist() : [];
        if (!st || !sl.length) return { key: '', html: '' };
        const other = s.id === 'A' ? 'B' : 'A';
        const tr = (app().deckTrack && app().deckTrack(other)) || sl[st.activeTrackIndex + 1];
        if (!tr || tr === s.track) return { key: 'none', html: '' };
        const D = decks();
        const libId = D.libIdFor(tr);
        const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
        const nk = transposeKey(keyFromCamelot(lib && lib.camelot) || keyFromText(tr.key), D.semitoneShift(other));
        const k = s.key;
        const key = `${tr.title}|${nk ? nk.pc + ':' + nk.minor : ''}|${k ? k.pc + ':' + k.minor : ''}|${prefs.names}`;
        if (!nk) return { key, html: `<span class="bh-lbl">PRÓXIMO</span> ${escapeHtml(tr.title)}` };
        let extra = '';
        if (k) {
            const a = scalePcs(k), b = scalePcs(nk);
            const nuevas = b.filter(pc => !a.includes(pc));
            extra = nuevas.length === 0 ? ' · <b class="ok">misma escala</b>'
                : ` · notas nuevas: <b class="warn">${nuevas.map(pc => pcName(pc, nk)).join(' ')}</b>`;
        }
        return {
            key, html: `<span class="bh-lbl">PRÓXIMO</span> ${escapeHtml(tr.title)} — <b>${pcName(nk.pc, nk, 'latin')} ${nk.minor ? 'menor' : 'mayor'}</b> (${pcName(nk.pc, nk, 'en')}${nk.minor ? 'm' : ''} · ${nk.camelot})${extra}`
        };
    }
    const escapeHtml = t => String(t || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    // -------------------------------------------------------------------------
    // Bucle
    // -------------------------------------------------------------------------
    let lastHead = 0;
    function loop(now) {
        requestAnimationFrame(loop);
        if (!ui || document.hidden || document.body.classList.contains('vj-mode-active')) return;
        const s = snapshot();
        if (!s) return;
        let chord = null;
        if (now - lastHead > 90) { chord = updateHeader(s); lastHead = now; loop.chord = chord; }
        else chord = loop.chord || null;
        drawTab(s);
        // Nota que suena y la que sigue, para el mástil
        let nowPos = null, nextPos = null;
        if (s.e && s.e.data && s.e.data.notes) {
            const notes = s.e.data.notes;
            const fing = fingFor(s.e);
            const i = firstFrom(notes, s.t - 1.5);
            for (let j = Math.max(0, i - 2); j < notes.length; j++) {
                const n = notes[j];
                if (n[0] <= s.t && s.t < n[0] + n[2]) nowPos = fing[j];
                if (n[0] > s.t) { nextPos = fing[j]; break; }
            }
            const shift = p => p && s.semis ? Object.assign({}, p, { f: p.f + s.semis }) : p;
            nowPos = shift(nowPos); nextPos = shift(nextPos);
        }
        drawBoard(s, nowPos, nextPos, chord);
    }

    // -------------------------------------------------------------------------
    // Hoja de bajo para imprimir (setlist completo)
    // -------------------------------------------------------------------------
    async function printSheet() {
        const sl = app().getSetlist ? app().getSetlist() : [];
        if (!sl.length) { flash('No hay setlist'); return; }
        const win = window.open('', '_blank');
        if (!win) { flash('El navegador bloqueó la ventana de impresión'); return; }
        win.document.write('<p style="font-family:sans-serif">Armando la hoja de bajo…</p>');
        const D = decks();
        const blocks = [];
        for (let i = 0; i < sl.length; i++) {
            const tr = sl[i];
            const libId = D.libIdFor(tr);
            const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
            const e = libId ? await load(libId) : null;
            const data = e && e.status === 'ready' ? e.data : null;
            const k = keyFromCamelot(lib && lib.camelot) || keyFromText(tr.key);
            const bpm = (lib && lib.bpm) || parseFloat(tr.bpm) || 120;
            const off = lib && lib.gridOffset !== undefined && lib.gridOffset !== null ? lib.gridOffset : 0;
            const barOf = t => Math.floor((t - off) / (240 / bpm)) + 1;
            let html = `<section><h2>${i + 1}. ${escapeHtml(tr.title)} <small>${escapeHtml(tr.artist || '')}</small></h2>`;
            html += `<div class="meta"><b>${k ? `${pcName(k.pc, k, 'latin')} ${k.minor ? 'menor' : 'mayor'} (${pcName(k.pc, k, 'en')}${k.minor ? 'm' : ''} · ${k.camelot})` : 'Tonalidad ?'}</b> · ${(+bpm).toFixed(1)} BPM · entra compás ${tr.entryBar || 1}, sale ${tr.exitBar || '—'}</div>`;
            if (k) html += `<div class="meta">Escala: ${scalePcs(k).map(pc => pcName(pc, k)).join(' ')} · Pentatónica: ${pentaPcs(k).map(pc => pcName(pc, k)).join(' ')}</div>`;
            if (data && data.sections) {
                html += '<table><tr><th>Sección</th><th>Compases</th><th>Acordes</th></tr>';
                data.sections.forEach(sec => {
                    const chs = (data.chords || []).filter(c => c[1] > sec[0] && c[0] < sec[1]).map(c => chordLabel(parseChord(c[2]), k));
                    const compact = chs.filter((c, j) => j === 0 || c !== chs[j - 1]);
                    html += `<tr><td>${sec[2]}</td><td>${barOf(sec[0])}–${barOf(sec[1]) - 1}</td><td>${compact.slice(0, 16).join(' · ')}${compact.length > 16 ? ' …' : ''}</td></tr>`;
                });
                html += '</table>';
                (data.riffs || []).filter(r => r.coverage >= 0.4).forEach(r => {
                    html += `<div class="riff"><b>Riff ${r.label}</b> (compás ${barOf(r.start)}, ${r.bars} comp.)<pre>${riffTab(r, prefs.strings)}</pre></div>`;
                });
            } else html += '<p class="na">Sin transcripción del bajo todavía.</p>';
            if (tr.intro) html += `<p class="notes">${escapeHtml(tr.intro)}</p>`;
            html += '</section>';
            blocks.push(html);
        }
        win.document.open();
        win.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Hoja de bajo — DJ Palooza</title>
            <style>
                body { font-family: Montserrat, Arial, sans-serif; color: #111; margin: 18px; }
                h1 { font-size: 20px; margin: 0 0 10px; }
                section { break-inside: avoid; border-top: 2px solid #222; padding: 8px 0 10px; }
                h2 { font-size: 16px; margin: 4px 0; } h2 small { font-weight: 400; color: #555; }
                .meta { font-size: 12px; margin: 2px 0; }
                table { border-collapse: collapse; font-size: 11px; margin: 6px 0; }
                td, th { border: 1px solid #bbb; padding: 2px 6px; text-align: left; }
                pre { font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; line-height: 1.25; margin: 2px 0 6px; }
                .riff { font-size: 12px; } .na { color: #777; font-size: 12px; } .notes { font-size: 11px; color: #444; font-style: italic; }
                @media print { body { margin: 8mm; } }
            </style></head><body><h1>Hoja de bajo — ${escapeHtml(document.title)} (${prefs.strings} cuerdas)</h1>${blocks.join('')}
            <script>window.onload = () => setTimeout(() => window.print(), 300);<\/script></body></html>`);
        win.document.close();
    }

    window.djBass = { load, cached, focusDeck, printSheet, toggleBassMode, toggleSolo, requestAnalysis, fingering, keyFromCamelot, keyFromText, pcName, scalePcs, prefs };
    document.addEventListener('DOMContentLoaded', build);
})();
