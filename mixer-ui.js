// =============================================================================
// DJ PALOOZA — Interfaz del mixer
// Perillas, faders, vúmetros y sección master conectados a window.djEngine.
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const controls = []; // { el, read } para refrescar desde el estado del motor

    // -------------------------------------------------------------------------
    // Perilla: arrastre vertical, rueda del mouse, doble clic = valor por defecto
    // -------------------------------------------------------------------------
    function midiRegister(el, midiId, label, def) {
        if (!midiId) return;
        el.dataset.midiId = midiId;
        if (window.djMidi) window.djMidi.register(midiId, Object.assign({ label }, def));
    }

    function makeKnob({ label, min = 0, max = 1, value, def, bipolar = false, size = 'md', onChange, title, midiId, midiLabel }) {
        const wrap = document.createElement('div');
        wrap.className = `mx-knob mx-knob-${size}`;
        if (title) wrap.title = title;
        wrap.innerHTML = `
            <svg viewBox="0 0 40 40" class="mx-knob-svg">
                <circle cx="20" cy="20" r="15" class="mx-knob-track"/>
                <path class="mx-knob-arc"/>
                <circle cx="20" cy="20" r="11" class="mx-knob-cap"/>
                <line x1="20" y1="20" x2="20" y2="10" class="mx-knob-pointer"/>
            </svg>
            <span class="mx-knob-label">${label}</span>`;
        const arc = wrap.querySelector('.mx-knob-arc');
        const pointer = wrap.querySelector('.mx-knob-pointer');
        let v = value;

        const START = -135, END = 135;
        const toAngle = x => START + ((x - min) / (max - min)) * (END - START);
        const polar = a => {
            const r = (a - 90) * Math.PI / 180;
            return [20 + 15 * Math.cos(r), 20 + 15 * Math.sin(r)];
        };

        function render() {
            const a = toAngle(v);
            pointer.setAttribute('transform', `rotate(${a} 20 20)`);
            const from = bipolar ? 0 : START;
            const [a0, a1] = a < from ? [a, from] : [from, a];
            if (Math.abs(a1 - a0) < 0.5) { arc.setAttribute('d', ''); return; }
            const [x0, y0] = polar(a0), [x1, y1] = polar(a1);
            const large = a1 - a0 > 180 ? 1 : 0;
            arc.setAttribute('d', `M ${x0} ${y0} A 15 15 0 ${large} 1 ${x1} ${y1}`);
        }

        function set(nv, emit = true) {
            v = clamp(nv, min, max);
            render();
            if (emit) onChange(v);
        }

        let dragY = null, dragV = 0;
        wrap.addEventListener('pointerdown', e => {
            dragY = e.clientY; dragV = v;
            wrap.setPointerCapture(e.pointerId);
            wrap.classList.add('dragging');
            e.preventDefault();
        });
        wrap.addEventListener('pointermove', e => {
            if (dragY === null) return;
            const fine = e.shiftKey ? 0.2 : 1;
            set(dragV + ((dragY - e.clientY) / 160) * (max - min) * fine);
        });
        const end = () => { dragY = null; wrap.classList.remove('dragging'); };
        wrap.addEventListener('pointerup', end);
        wrap.addEventListener('pointercancel', end);
        wrap.addEventListener('dblclick', () => set(def !== undefined ? def : value));
        wrap.addEventListener('wheel', e => {
            e.preventDefault();
            set(v - Math.sign(e.deltaY) * (max - min) / 50);
        }, { passive: false });

        render();
        midiRegister(wrap, midiId, midiLabel || label, { type: 'abs', set: x => set(min + x * (max - min)) });
        return { el: wrap, set, get: () => v };
    }

    // -------------------------------------------------------------------------
    // Fader vertical u horizontal
    // -------------------------------------------------------------------------
    function makeFader({ orientation = 'vertical', min = 0, max = 1, value, def, onChange, className = '', invert = false, center = false, midiId, midiLabel }) {
        const wrap = document.createElement('div');
        wrap.className = `mx-fader mx-fader-${orientation} ${className}`;
        wrap.innerHTML = `<div class="mx-fader-slot">${center ? '<div class="mx-fader-center"></div>' : ''}</div><div class="mx-fader-cap"></div>`;
        const cap = wrap.querySelector('.mx-fader-cap');
        let v = value;
        const vertical = orientation === 'vertical';

        // Posición 0..1 a lo largo del recorrido (0 = abajo/izquierda)
        const posOf = x => {
            const p = (x - min) / (max - min);
            return invert ? 1 - p : p;
        };
        const valOf = p => min + (invert ? 1 - p : p) * (max - min);

        function render() {
            const p = posOf(v);
            if (vertical) cap.style.bottom = `calc(${p * 100}% - ${p * 22}px)`;
            else cap.style.left = `calc(${p * 100}% - ${p * 22}px)`;
        }

        function set(nv, emit = true) {
            v = clamp(nv, min, max);
            render();
            if (emit) onChange(v);
        }

        function fromPointer(e) {
            const r = wrap.getBoundingClientRect();
            const p = vertical
                ? 1 - (e.clientY - r.top - 11) / (r.height - 22)
                : (e.clientX - r.left - 11) / (r.width - 22);
            set(valOf(clamp(p, 0, 1)));
        }

        let dragging = false;
        wrap.addEventListener('pointerdown', e => {
            dragging = true;
            wrap.setPointerCapture(e.pointerId);
            fromPointer(e);
            e.preventDefault();
        });
        wrap.addEventListener('pointermove', e => { if (dragging) fromPointer(e); });
        wrap.addEventListener('pointerup', () => { dragging = false; });
        wrap.addEventListener('pointercancel', () => { dragging = false; });
        wrap.addEventListener('dblclick', () => set(def !== undefined ? def : value));
        wrap.addEventListener('wheel', e => {
            e.preventDefault();
            const dir = vertical ? -Math.sign(e.deltaY) : Math.sign(e.deltaY);
            set(v + dir * (max - min) / 100 * (invert ? -1 : 1));
        }, { passive: false });

        render();
        midiRegister(wrap, midiId, midiLabel, { type: 'abs', set: x => set(min + (invert ? 1 - x : x) * (max - min)) });
        return { el: wrap, set, get: () => v };
    }

    // -------------------------------------------------------------------------
    // Vúmetro de segmentos con retención de pico
    // -------------------------------------------------------------------------
    function makeMeter(segments = 16) {
        const el = document.createElement('div');
        el.className = 'mx-meter';
        for (let i = 0; i < segments; i++) {
            const s = document.createElement('div');
            s.className = 'mx-seg ' + (i >= segments - 2 ? 'red' : i >= segments - 5 ? 'amber' : 'green');
            el.appendChild(s);
        }
        const segs = Array.from(el.children).reverse(); // índice 0 = abajo
        let hold = 0, holdT = 0, smooth = 0;
        return {
            el,
            update(peak) {
                // Escala en dB: -48 .. 0 dBFS
                const db = peak > 0 ? 20 * Math.log10(peak) : -100;
                const lvl = clamp((db + 48) / 48, 0, 1);
                smooth = lvl > smooth ? lvl : smooth * 0.9 + lvl * 0.1;
                const now = performance.now();
                if (smooth >= hold || now - holdT > 900) { hold = smooth; holdT = now; }
                const n = Math.round(smooth * segments);
                const h = Math.min(segments - 1, Math.round(hold * segments) - 1);
                segs.forEach((s, i) => s.classList.toggle('on', i < n || i === h));
            }
        };
    }

    function button(label, cls, onClick, title, midiId, midiLabel) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `mx-btn ${cls || ''}`;
        b.innerHTML = label;
        if (title) b.title = title;
        b.addEventListener('click', onClick);
        midiRegister(b, midiId, midiLabel || title || label, { type: 'button', press: () => onClick() });
        return b;
    }

    function div(cls, children = []) {
        const d = document.createElement('div');
        d.className = cls;
        children.forEach(c => c && d.appendChild(c));
        return d;
    }

    // -------------------------------------------------------------------------
    // Strip de deck
    // -------------------------------------------------------------------------
    function buildDeckStrip(id) {
        const D = () => engine.deck(id);
        const st = () => (D() ? D().state : null);
        const strip = div(`mx-strip mx-strip-${id.toLowerCase()}`);

        // Cabecera: qué tema tiene el deck (título y artista), si está al aire o es el próximo,
        // tempo y pitch. deck-ui suma la tonalidad, el tiempo que falta y la vista general.
        const head = div('mx-strip-head');
        head.innerHTML = `
            <span class="mx-deck-tag">DECK ${id}</span>
            <span class="mx-deck-role" id="mx-role-${id}"></span>
            <span class="mx-deck-title" id="mx-title-${id}">—</span>
            <span class="mx-deck-artist" id="mx-artist-${id}"></span>
            <span class="mx-deck-bpm"><b id="mx-bpm-${id}">---.-</b> BPM</span>
            <span class="mx-deck-pitch" id="mx-pitch-${id}">+0.0%</span>`;
        strip.appendChild(head);

        const body = div('mx-strip-body');

        // --- Columna EQ ---
        const eqCol = div('mx-col mx-eq');
        const trim = makeKnob({ label: 'TRIM', value: 0.5, def: 0.5, bipolar: true, size: 'sm', title: 'Ganancia de entrada (-12/+12 dB)', onChange: v => D() && D().setTrim(v), midiId: `${id}.trim`, midiLabel: `Deck ${id} · Trim` });
        eqCol.appendChild(trim.el);
        controls.push({ read: () => st() && trim.set(st().trim, false) });

        [['hi', 'HI'], ['mid', 'MID'], ['low', 'LOW']].forEach(([band, label]) => {
            const k = makeKnob({ label, value: 0.5, def: 0.5, bipolar: true, title: `${label}: doble clic = 0 dB, todo a la izquierda = kill`, onChange: v => D() && D().setEq(band, v), midiId: `${id}.eq.${band}`, midiLabel: `Deck ${id} · EQ ${label}` });
            const killKey = 'kill' + band.charAt(0).toUpperCase() + band.slice(1);
            const kill = button('KILL', 'mx-kill', () => { if (D()) D().toggleKill(band); }, `Cortar ${label}`, `${id}.kill.${band}`, `Deck ${id} · Kill ${label}`);
            eqCol.appendChild(div('mx-eq-row', [k.el, kill]));
            controls.push({ read: () => { if (!st()) return; k.set(st()[band], false); kill.classList.toggle('active', st()[killKey]); } });
        });

        // --- Columna filtro + cue + fader ---
        const chCol = div('mx-col mx-channel');
        const filt = makeKnob({ label: 'FILTER', min: -1, max: 1, value: 0, def: 0, bipolar: true, title: 'Izquierda: pasa-bajos · Derecha: pasa-altos', onChange: v => D() && D().setFilter(v), midiId: `${id}.filter`, midiLabel: `Deck ${id} · Filtro` });
        chCol.appendChild(filt.el);
        controls.push({ read: () => st() && filt.set(st().filter, false) });

        const cue = button('<i class="fa-solid fa-headphones"></i> CUE', 'mx-cue', () => D() && D().toggleCue(), 'Escuchar este deck por auriculares', `${id}.phones`, `Deck ${id} · Cue auriculares`);
        chCol.appendChild(cue);
        controls.push({ read: () => st() && cue.classList.toggle('active', st().cue) });

        const meter = makeMeter(18);
        const fader = makeFader({ value: 1, def: 1, onChange: v => { if (D()) { D().setFader(v); if (window.updateDeckVolumes) window.updateDeckVolumes(); } }, className: 'mx-ch-fader', midiId: `${id}.fader`, midiLabel: `Deck ${id} · Fader de canal` });
        chCol.appendChild(div('mx-fader-meter', [meter.el, fader.el]));
        controls.push({ read: () => st() && fader.set(st().fader, false) });

        // --- Columna tempo ---
        const tCol = div('mx-col mx-tempo');
        const pitch = makeFader({ min: -1, max: 1, value: 0, def: 0, invert: true, center: true, className: 'mx-pitch-fader', onChange: v => D() && D().setPitch(v), midiId: `${id}.pitch`, midiLabel: `Deck ${id} · Pitch` });
        tCol.appendChild(pitch.el);
        controls.push({ read: () => st() && pitch.set(st().pitch, false) });

        const ranges = div('mx-range-group');
        [8, 16, 50].forEach(r => {
            const b = button(`±${r}`, 'mx-range', () => D() && D().setPitchRange(r), `Rango de tempo ±${r}%`);
            ranges.appendChild(b);
            controls.push({ read: () => st() && b.classList.toggle('active', st().pitchRange === r) });
        });
        tCol.appendChild(ranges);

        const keylock = button('<i class="fa-solid fa-lock"></i> KEY', 'mx-keylock', () => D() && D().setKeylock(!D().state.keylock), 'Keylock: mantiene la tonalidad al cambiar el tempo', `${id}.keylock`, `Deck ${id} · Keylock`);
        tCol.appendChild(keylock);
        controls.push({ read: () => st() && keylock.classList.toggle('active', st().keylock) });

        const reset = button('0%', 'mx-reset', () => D() && D().setPitch(0), 'Volver al tempo original');
        tCol.appendChild(reset);
        body.appendChild(tCol);

        // El pitch queda en el deck; el canal (TRIM, EQ, filtro, CUE y fader) va al mixer del centro,
        // con el fader del lado del master
        const chan = div(`mx-chan mx-chan-${id.toLowerCase()}`, id === 'A' ? [eqCol, chCol] : [chCol, eqCol]);

        strip.appendChild(body);
        return { el: strip, meter, head, body, chan };
    }

    // -------------------------------------------------------------------------
    // Sección master
    // -------------------------------------------------------------------------
    function buildMasterSection() {
        const m = div('mx-master');
        m.innerHTML = `<div class="mx-strip-head"><span class="mx-deck-tag mx-tag-master">MASTER</span>
            <span class="mx-limit" id="mx-limit" title="Limitador del master actuando">LIMIT</span></div>`;

        const row = div('mx-master-row');

        // Master + vúmetro estéreo
        const meterL = makeMeter(18), meterR = makeMeter(18);
        const master = makeKnob({ label: 'MASTER', value: engine.state.master, def: 0.78, onChange: v => engine.setMaster(v), midiId: 'master.level', midiLabel: 'Master · Volumen' });
        controls.push({ read: () => master.set(engine.state.master, false) });
        row.appendChild(div('mx-col mx-master-col', [master.el, div('mx-stereo-meter', [meterL.el, meterR.el])]));

        // Auriculares
        const hp = makeKnob({ label: 'PHONES', value: engine.state.headphones, def: 0.8, onChange: v => engine.setHeadphones(v), title: 'Volumen de auriculares', midiId: 'phones.level', midiLabel: 'Auriculares · Volumen' });
        const mix = makeKnob({ label: 'CUE/MST', value: engine.state.cueMix, def: 0, bipolar: false, onChange: v => engine.setCueMix(v), title: 'Mezcla en auriculares: izquierda = cue, derecha = master', midiId: 'phones.mix', midiLabel: 'Auriculares · Mezcla cue/master' });
        controls.push({ read: () => { hp.set(engine.state.headphones, false); mix.set(engine.state.cueMix, false); } });
        row.appendChild(div('mx-col mx-phones-col', [hp.el, mix.el]));

        m.appendChild(row);

        // Grabación y botón de los ajustes de salida
        const foot = div('mx-rec-row');
        foot.innerHTML = `
            <button type="button" class="mx-btn mx-rec" id="mx-rec"><i class="fa-solid fa-circle"></i> REC</button>
            <span class="mx-rec-time" id="mx-rec-time">00:00</span>
            <button type="button" class="mx-btn mx-cfg-btn" id="mx-cfg-btn" title="Salida de audio, placa y curva del crossfader" aria-expanded="false"><i class="fa-solid fa-gear"></i></button>`;
        m.appendChild(foot);

        // Ajustes de salida: se abren con el engranaje (no se tocan durante el show)
        const cfg = div('mx-config');
        cfg.innerHTML = `
            <div class="mx-config-head">SALIDA DE AUDIO
                <button type="button" class="mx-btn mx-cfg-close" title="Cerrar (Esc)"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <label class="mx-field">SALIDA
                <select id="mx-output-mode">
                    <option value="stereo">Estéreo (sin cue)</option>
                    <option value="split">Split: master izq · cue der</option>
                    <option value="quad">Placa 4 canales: 1/2 master · 3/4 cue</option>
                </select>
            </label>
            <label class="mx-field">PLACA
                <select id="mx-output-device"><option value="">Predeterminada del sistema</option></select>
            </label>
            <label class="mx-field">CURVA X-FADER
                <select id="mx-xfader-curve">
                    <option value="smooth">Suave (potencia constante)</option>
                    <option value="sharp">Corte (scratch)</option>
                    <option value="linear">Lineal</option>
                </select>
            </label>`;
        m.appendChild(cfg);

        const cfgBtn = foot.querySelector('#mx-cfg-btn');
        const setCfg = open => {
            m.classList.toggle('cfg-open', open);
            cfgBtn.classList.toggle('active', open);
            cfgBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) refreshDevices();
        };
        cfgBtn.addEventListener('click', () => setCfg(!m.classList.contains('cfg-open')));
        cfg.querySelector('.mx-cfg-close').addEventListener('click', () => setCfg(false));
        document.addEventListener('pointerdown', e => {
            if (m.classList.contains('cfg-open') && !cfg.contains(e.target) && !cfgBtn.contains(e.target)) setCfg(false);
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && m.classList.contains('cfg-open')) setCfg(false);
        });

        const modeSel = cfg.querySelector('#mx-output-mode');
        const devSel = cfg.querySelector('#mx-output-device');
        const curveSel = cfg.querySelector('#mx-xfader-curve');
        modeSel.addEventListener('change', () => {
            engine.setOutputMode(modeSel.value);
            if (engine.state.outputMode !== modeSel.value) {
                alert('La placa de audio actual no tiene 4 canales de salida. Se usa salida estéreo.');
            }
            savePrefs();
        });
        curveSel.addEventListener('change', () => { engine.setCrossfaderCurve(curveSel.value); savePrefs(); });
        devSel.addEventListener('change', async () => {
            try { await engine.setOutputDevice(devSel.value); savePrefs(); }
            catch (e) { alert('No se pudo cambiar la placa de audio: ' + e.message); }
        });
        devSel.addEventListener('focus', refreshDevices);
        controls.push({ read: () => { modeSel.value = engine.state.outputMode; curveSel.value = engine.state.xfaderCurve; } });

        foot.querySelector('#mx-rec').addEventListener('click', toggleRecording);

        return { el: m, meterL, meterR };
    }

    async function refreshDevices() {
        const sel = document.getElementById('mx-output-device');
        if (!sel || !engine.ready) return;
        if (!engine.canSelectDevice()) {
            sel.disabled = true;
            sel.title = 'Este navegador no permite elegir la placa. Usá Chrome o Edge actualizados.';
            return;
        }
        const devices = await engine.listOutputDevices();
        const current = sel.value;
        sel.innerHTML = '<option value="">Predeterminada del sistema</option>' +
            devices.filter(d => d.deviceId && d.deviceId !== 'default')
                .map(d => `<option value="${d.deviceId}">${d.label || 'Salida ' + d.deviceId.slice(0, 6)}</option>`).join('');
        sel.value = current;
    }

    async function toggleRecording() {
        if (!engine.ready) { alert('Primero dale PLAY a un tema para activar el motor de audio.'); return; }
        const btn = document.getElementById('mx-rec');
        if (!engine.recording) {
            engine.startRecording();
            btn.classList.add('active');
            return;
        }
        btn.classList.remove('active');
        const res = await engine.stopRecording();
        if (!res || !res.blob.size) return;
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        const ext = (res.mimeType || '').includes('ogg') ? 'ogg' : 'webm';
        const name = `dj-palooza-set-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${ext}`;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(res.blob);
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }

    // -------------------------------------------------------------------------
    // Preferencias persistentes
    // -------------------------------------------------------------------------
    const PREFS_KEY = 'dj_palooza_mixer_prefs';

    function savePrefs() {
        if (!engine.ready) return;
        const deck = id => {
            const s = engine.deck(id) && engine.deck(id).state;
            return s ? { pitchRange: s.pitchRange, keylock: s.keylock } : {};
        };
        localStorage.setItem(PREFS_KEY, JSON.stringify({
            master: engine.state.master, headphones: engine.state.headphones, cueMix: engine.state.cueMix,
            outputMode: engine.state.outputMode, xfaderCurve: engine.state.xfaderCurve,
            device: (document.getElementById('mx-output-device') || {}).value || '',
            A: deck('A'), B: deck('B')
        }));
    }

    async function loadPrefs() {
        let p;
        try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null'); } catch (e) { p = null; }
        if (!p) return;
        if (p.master !== undefined) engine.setMaster(p.master);
        if (p.headphones !== undefined) engine.setHeadphones(p.headphones);
        if (p.cueMix !== undefined) engine.setCueMix(p.cueMix);
        if (p.xfaderCurve) engine.setCrossfaderCurve(p.xfaderCurve);
        ['A', 'B'].forEach(id => {
            const d = engine.deck(id);
            if (!d || !p[id]) return;
            if (p[id].pitchRange) d.setPitchRange(p[id].pitchRange);
            if (p[id].keylock !== undefined) d.setKeylock(p[id].keylock);
        });
        if (p.device && engine.canSelectDevice()) {
            try {
                await refreshDevices();
                await engine.setOutputDevice(p.device);
                const sel = document.getElementById('mx-output-device');
                if (sel) sel.value = p.device;
            } catch (e) { console.warn('Placa guardada no disponible:', e); }
        }
        if (p.outputMode) engine.setOutputMode(p.outputMode);
    }

    // -------------------------------------------------------------------------
    // Armado del panel y bucle de refresco
    // -------------------------------------------------------------------------
    let meters = null;

    function build() {
        const host = document.getElementById('mixer-panel');
        if (!host) return;
        const a = buildDeckStrip('A');
        const master = buildMasterSection();
        const b = buildDeckStrip('B');
        // Mixer en el centro: canal A, master y canal B, entre los dos decks; abajo, el crossfader
        const xfRow = div('mx-xf-row');
        const center = div('mx-center', [a.chan, master.el, b.chan, xfRow]);
        const inner = div('mx-inner', [a.el, center, b.el]);
        host.appendChild(inner);
        meters = { A: a.meter, B: b.meter, L: master.meterL, R: master.meterR };
        window.djMixerParts = { host, inner, strips: { A: a, B: b }, master, center };

        // El crossfader es uno solo: con la consola abierta baja al mixer, entre los dos faders de
        // canal (como en cualquier mixer); en la vista del show vuelve a su lugar de arriba
        const xf = document.querySelector('.crossfader-track');
        if (xf) {
            const home = { parent: xf.parentNode, next: xf.nextElementSibling };
            const place = () => {
                const open = document.body.classList.contains('mixer-open');
                if (open && xf.parentNode !== xfRow) xfRow.appendChild(xf);
                else if (!open && xf.parentNode !== home.parent) home.parent.insertBefore(xf, home.next);
            };
            new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ['class'] });
            place();
        }

        const toggle = document.getElementById('btn-mixer-toggle');
        const setOpen = open => {
            document.body.classList.toggle('mixer-open', open);
            if (toggle) toggle.classList.toggle('active', open);
            localStorage.setItem('dj_palooza_mixer_open', open ? '1' : '0');
            window.dispatchEvent(new Event('resize'));
        };
        if (toggle) toggle.addEventListener('click', () => setOpen(!document.body.classList.contains('mixer-open')));
        setOpen(localStorage.getItem('dj_palooza_mixer_open') !== '0');

        document.addEventListener('keydown', e => {
            if (e.target.closest('input, textarea, select')) return;
            if (e.key === 'm' || e.key === 'M') setOpen(!document.body.classList.contains('mixer-open'));
        });

        engine.on('change', () => { refresh(); savePrefs(); });
        engine.on('ready', async () => {
            await loadPrefs();
            refresh();
            refreshDevices();
            host.classList.add('engine-ready');
        });

        requestAnimationFrame(tick);
    }

    let refreshQueued = false;
    function refresh() {
        if (refreshQueued) return;
        refreshQueued = true;
        requestAnimationFrame(() => {
            refreshQueued = false;
            controls.forEach(c => c.read());
        });
    }

    function deckInfo(id) {
        // app.js expone qué tema hay cargado en cada deck
        return typeof window.getDeckTrack === 'function' ? window.getDeckTrack(id) : null;
    }

    function tick() {
        requestAnimationFrame(tick);
        if (!meters || !document.body.classList.contains('mixer-open')) return;

        ['A', 'B'].forEach(id => {
            const d = engine.deck(id);
            meters[id].update(d ? d.getLevel() : 0);
            const track = deckInfo(id);
            const rate = d ? d.getRate() : 1;
            const titleEl = document.getElementById(`mx-title-${id}`);
            const artistEl = document.getElementById(`mx-artist-${id}`);
            const bpmEl = document.getElementById(`mx-bpm-${id}`);
            const pitchEl = document.getElementById(`mx-pitch-${id}`);
            const title = track ? track.title : '—';
            const artist = track ? (track.artist || '') : '';
            const full = track ? (artist ? `${title} — ${artist}` : title) : '';
            if (titleEl.textContent !== title) titleEl.textContent = title;
            if (titleEl.title !== full) titleEl.title = full;
            if (artistEl.textContent !== artist) { artistEl.textContent = artist; artistEl.title = artist; }
            // BPM real: el del beatgrid analizado (si existe) por el pitch actual
            const bpmVal = window.djDecks && track ? window.djDecks.effectiveBpm(id) : (track && track.bpm ? parseFloat(track.bpm) * rate : 0);
            const bpm = bpmVal ? bpmVal.toFixed(1) : '---.-';
            if (bpmEl.textContent !== bpm) bpmEl.textContent = bpm;
            const pct = ((rate - 1) * 100);
            const pctTxt = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
            if (pitchEl.textContent !== pctTxt) pitchEl.textContent = pctTxt;
        });

        const [l, r] = engine.masterLevels();
        meters.L.update(l);
        meters.R.update(r);
        const limitEl = document.getElementById('mx-limit');
        if (limitEl) limitEl.classList.toggle('active', engine.limiterReduction() < -1);

        const recEl = document.getElementById('mx-rec-time');
        if (recEl) {
            const s = Math.floor(engine.recordingSeconds());
            const txt = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
            if (recEl.textContent !== txt) recEl.textContent = txt;
        }
    }

    window.djMixerUI = { refresh, refreshDevices, makeKnob, makeFader, button };
    document.addEventListener('DOMContentLoaded', build);
})();
