// =============================================================================
// DJ PALOOZA — Controlador Pioneer DDJ-WeGO (y cualquier MIDI)
// -----------------------------------------------------------------------------
// Escucha todas las entradas MIDI. Primero valen las asignaciones de MIDI LEARN;
// después, el mapa del DDJ-WeGO3 (mixer en canal 7, decks en canales 1 y 2,
// efectos en 5 y 6; faders y perillas de 14 bits). Prende las luces del
// controlador según el estado de cada deck.
//
// Toma suave ("soft takeover"): si el piloto automático o SYNC movieron algo, el
// fader/perilla física no salta: toma el control cuando la llevás hasta el valor actual.
//
// Mapa por defecto (deck 1 = A, deck 2 = B):
//   PLAY, CUE, SYNC (SHIFT+SYNC: tempo original), JOG (sonando: frenar/acelerar;
//   parado: buscar; SHIFT: búsqueda rápida), LOOP = loop de 1 compás,
//   ½ / ×2 = achicar/agrandar (con SHIFT: salto de compases ‹ ›), SHIFT+LOOP = EXTENDER,
//   pads HOT CUE 1-4 (SHIFT borra), pads SAMPLER: EXTENDER · MEZCLAR YA · SALTAR · MODO BAJO
//   (con SHIFT: PILOTO · ECO de salida · salto −4 · salto +4),
//   FX1 = ECO, FX2 = REVERB, FX3 = MODO BAJO (SHIFT: eco de salida, SOLO BAJO, PILOTO),
//   BROWSE: recorrer el setlist, apretar: cargar como próximo, LOAD A/B: cargar en el deck.
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const D = () => window.djDecks;
    const app = () => window.djApp || {};
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const hex = n => n.toString(16).toUpperCase().padStart(2, '0');

    const SETTINGS_KEY = 'dj_palooza_controller';
    const settings = Object.assign({ profile: 'auto', invertPitch: false, jogSens: 1 },
        (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch (e) { return {}; } })());
    const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

    let access = null;
    const ports = new Map();   // id -> { input, output, wego }
    const msb = {};
    const take = {};           // toma suave: name -> { caught, lastPhys, lastApplied }
    const leds = {};           // "puerto:st:nota" -> 0/1 último enviado
    const monitor = [];
    let shift = false;
    let midiError = null;      // por qué no hay acceso MIDI (permiso negado, navegador sin MIDI)
    const jogTimers = {};

    // -------------------------------------------------------------------------
    // Conexión
    // -------------------------------------------------------------------------
    function init() {
        if (!navigator.requestMIDIAccess) { midiError = 'unsupported'; badge('MIDI NO SOPORTADO (usá Chrome o Edge)', false); renderMonitor(); return; }
        navigator.requestMIDIAccess({ sysex: false }).then(a => {
            access = a;
            midiError = null;
            access.onstatechange = scan;
            scan();
        }, err => {
            midiError = (err && (err.name || err.message)) || 'error';
            console.warn('MIDI sin acceso:', midiError);
            badge('MIDI SIN PERMISO · TOCÁ ACÁ', false);
            renderMonitor();
        });
    }

    function isWego(name) {
        if (settings.profile === 'none') return false;
        if (settings.profile === 'wego3') return true;
        return /wego|ddj/i.test(name || '');
    }

    function scan() {
        if (!access) return;
        const seen = new Set();
        access.inputs.forEach(input => {
            seen.add(input.id);
            if (!ports.has(input.id)) {
                const p = { input, output: null, wego: isWego(input.name) };
                input.onmidimessage = e => onMessage(p, e.data);
                ports.set(input.id, p);
                console.log(`[MIDI] entrada: ${input.name}${p.wego ? ' (mapa DDJ-WeGO)' : ''}`);
            }
        });
        ports.forEach((p, id) => { if (!seen.has(id) || p.input.state === 'disconnected') ports.delete(id); });
        // Salida para las luces: la del mismo dispositivo
        ports.forEach(p => {
            p.wego = isWego(p.input.name);
            p.output = null;
            access.outputs.forEach(o => {
                if (o.state !== 'disconnected' && (o.name === p.input.name || (o.manufacturer === p.input.manufacturer && namesMatch(o.name, p.input.name)))) p.output = o;
            });
        });
        Object.keys(leds).forEach(k => delete leds[k]);
        const names = Array.from(ports.values()).map(p => p.input.name);
        if (names.length) badge(names.join(' + ').toUpperCase(), true);
        else badge('MIDI DESCONECTADO', false);
        renderMonitor();
    }
    const namesMatch = (a, b) => (a || '').replace(/\s*\d+$/, '').toLowerCase() === (b || '').replace(/\s*\d+$/, '').toLowerCase();

    function badge(text, connected) {
        const el = document.getElementById('midi-status');
        if (!el) return;
        el.innerHTML = `<i class="fa-solid fa-plug"></i> ${text}`;
        el.classList.toggle('connected', connected);
    }
    function blink() {
        const el = document.getElementById('midi-status');
        if (!el) return;
        el.classList.remove('activity');
        void el.offsetWidth;
        el.classList.add('activity');
    }

    // -------------------------------------------------------------------------
    // Mensajes
    // -------------------------------------------------------------------------
    function onMessage(p, data) {
        if (!data || data.length < 2) return;
        const [st, d1, d2 = 0] = data;
        if (st >= 0xF0) return; // reloj, sysex
        blink();
        let label = null;
        if (window.djMidi && window.djMidi.handle(data)) label = 'MIDI LEARN';
        else if (p.wego) {
            try { label = wego(st, d1, d2); } catch (e) { console.error(e); label = 'error: ' + e.message; }
        }
        log(p, st, d1, d2, label);
    }

    function log(p, st, d1, d2, label) {
        monitor.unshift({ t: new Date(), port: p.input.name, msg: `${hex(st)} ${hex(d1)} ${hex(d2)}`, label: label || '—' });
        if (monitor.length > 60) monitor.pop();
        if (monitorOpen) renderMonitor();
    }

    const rel = v => (v > 64 ? v - 128 : v); // codificadores relativos (complemento a dos)

    function value14(st, cc, d2, isLsb) {
        const k = `${st}:${cc}`;
        if (isLsb) return (((msb[k] || 0) << 7) | d2) / 16383;
        msb[k] = d2;
        return (d2 << 7) / 16383;
    }

    // Toma suave: devuelve true si el valor físico puede aplicarse
    function pickup(name, v, soft) {
        const s = take[name] || (take[name] = { caught: true, lastPhys: v, lastApplied: soft });
        if (Math.abs(soft - s.lastApplied) > 0.02) s.caught = false; // lo cambió el piloto, SYNC o la pantalla
        if (!s.caught) {
            const crossed = (s.lastPhys - soft) * (v - soft) <= 0;
            if (Math.abs(v - soft) < 0.04 || crossed) s.caught = true;
        }
        s.lastPhys = v;
        if (s.caught) s.lastApplied = v;
        return s.caught;
    }
    function caughtAfter(name, applied) { if (take[name]) take[name].lastApplied = applied; }

    function ensureEngine() {
        if (!engine.ready && app().ensureAudioEngine) app().ensureAudioEngine();
        return engine.ready;
    }

    function wego(st, d1, d2) {
        const type = st & 0xF0, ch = st & 0x0F;
        const isNote = type === 0x90 || type === 0x80;
        const on = type === 0x90 && d2 > 0;
        const dk = D();

        // ---------------- Mixer (canal 7) ----------------
        if (ch === 6) {
            if (type === 0xB0) {
                const pairs = { 0x1F: 'xf', 0x07: 'A.hi', 0x0B: 'A.mid', 0x0F: 'A.low', 0x13: 'A.fader', 0x08: 'B.hi', 0x0C: 'B.mid', 0x10: 'B.low', 0x15: 'B.fader' };
                const isLsb = d1 >= 0x20 && d1 < 0x40 && !!pairs[d1 - 0x20];
                const base = isLsb ? d1 - 0x20 : d1;
                const name = pairs[base];
                if (name) {
                    if (!ensureEngine()) return 'motor apagado';
                    const v = value14(st, base, d2, isLsb);
                    if (name === 'xf') {
                        if (!pickup('xf', v, engine.state.crossfader)) return 'Crossfader (llevalo a la posición actual)';
                        if (app().setCrossfader) app().setCrossfader(v); else engine.setCrossfader(v);
                        return 'Crossfader';
                    }
                    const [id, what] = name.split('.');
                    const ed = engine.deck(id);
                    if (what === 'fader') {
                        if (!pickup(name, v, ed.state.fader)) return `Fader ${id} (llevalo a la posición actual)`;
                        ed.setFader(v);
                        if (window.updateDeckVolumes) window.updateDeckVolumes();
                        return `Fader ${id}`;
                    }
                    if (!pickup(name, v, ed.state[what])) return `EQ ${what.toUpperCase()} ${id} (llevala a la posición actual)`;
                    ed.setEq(what, v);
                    return `EQ ${what.toUpperCase()} ${id}`;
                }
                if (d1 === 0x40 || d1 === 0x64) {
                    const n = rel(d2) * (d1 === 0x64 ? 5 : 1);
                    if (app().browse) app().browse(n);
                    return `Browse ${n > 0 ? '+' : ''}${n}`;
                }
                return null;
            }
            if (isNote) {
                if (d1 === 0x4F) { shift = on; return 'SHIFT'; }
                if (!on) return 'soltar';
                switch (d1) {
                    case 0x41: if (app().loadSelected) app().loadSelected(null); return 'Browse: cargar como próximo';
                    case 0x42: if (window.djLibrary && window.djLibrary.toggle) window.djLibrary.toggle(); return 'SHIFT+Browse: biblioteca';
                    case 0x46: case 0x58: if (app().loadSelected) app().loadSelected('A'); return 'LOAD A';
                    case 0x47: case 0x59: if (app().loadSelected) app().loadSelected('B'); return 'LOAD B';
                    case 0x54: if (ensureEngine()) engine.deck('A').toggleCue(); return 'Auriculares A';
                    case 0x55: if (ensureEngine()) engine.deck('B').toggleCue(); return 'Auriculares B';
                    case 0x5B: if (ensureEngine()) engine.setCueMix(engine.state.cueMix > 0.5 ? 0 : 1); return 'Auriculares: cue/master';
                }
                return null;
            }
            return null;
        }

        // ---------------- Efectos (canales 5 y 6) ----------------
        if ((ch === 4 || ch === 5) && isNote) {
            const id = ch === 4 ? 'A' : 'B';
            if (!on) return 'soltar';
            if (!ensureEngine()) return 'motor apagado';
            switch (d1) {
                case 0x43: dk.toggleEcho(id); return `ECO ${id}`;
                case 0x44: dk.toggleReverb(id); return `REVERB ${id}`;
                case 0x45: if (window.djBass) window.djBass.toggleBassMode(); return 'MODO BAJO';
                case 0x4D: dk.echoOut(id, { beats: 1, fadeBeats: 2 }); return `ECO DE SALIDA ${id}`;
                case 0x4E: if (window.djBass) window.djBass.toggleSolo(); return 'SOLO BAJO';
                case 0x4F: if (window.djPilot) window.djPilot.setEnabled(!window.djPilot.isEnabled()); return 'PILOTO';
            }
            return null;
        }

        // ---------------- Decks (canales 1 y 2) ----------------
        if (ch !== 0 && ch !== 1) return null;
        const id = ch === 0 ? 'A' : 'B';
        if (type === 0xB0) {
            if (d1 === 0x00 || d1 === 0x20) {
                if (!ensureEngine()) return 'motor apagado';
                const v = value14(st, 0x00, d2, d1 === 0x20);
                let p = (v - 0.5) * 2;
                if (settings.invertPitch) p = -p;
                const ed = engine.deck(id);
                // toma suave sobre el pitch del deck (SYNC puede haberlo cambiado)
                if (!pickup(`${id}.pitch`, (p + 1) / 2, (ed.state.pitch + 1) / 2)) return `Tempo ${id} (llevalo a la posición actual)`;
                if (dk.D[id].sync) dk.setSync(id, false);
                dk.cancelGlide(id);
                ed.setPitch(clamp(p, -1, 1));
                return `Tempo ${id}`;
            }
            if ([0x21, 0x22, 0x26, 0x27].includes(d1)) {
                jog(id, d2 - 64, d1 === 0x26 || d1 === 0x27 || shift, d1 === 0x22 || d1 === 0x27); // 0x40 = quieto
                return `Jog ${id}`;
            }
            return null;
        }
        if (!isNote) return null;
        if (d1 === 0x36 || d1 === 0x67) return `Jog ${id} (toque)`;
        if (d1 === 0x0C) {
            // CUE como en las bandejas: se mantiene apretado para preescuchar
            if (on) { ensureEngine(); dk.cueDown(id); return `CUE ${id}`; }
            dk.cueUp(id);
            return `CUE ${id} (soltar)`;
        }
        if (!on) return 'soltar';
        ensureEngine();
        const pad = [0x2E, 0x2F, 0x30, 0x31].indexOf(d1);
        if (pad >= 0) { dk.hotCue(id, pad, shift); return `Hot cue ${pad + 1} ${id}${shift ? ' (borrar)' : ''}`; }
        const padDel = [0x5F, 0x60, 0x61, 0x62].indexOf(d1);
        if (padDel >= 0) { dk.hotCue(id, padDel, true); return `Borrar hot cue ${padDel + 1} ${id}`; }
        const samp = [0x3C, 0x3E, 0x40, 0x42].indexOf(d1);
        const sampShift = [0x3D, 0x3F, 0x41, 0x43].indexOf(d1);
        const pilot = window.djPilot;
        if (samp >= 0 && !shift) {
            if (samp === 0 && pilot) { pilot.toggleExtender(); return 'EXTENDER'; }
            if (samp === 1 && pilot) { pilot.mixNow(); return 'MEZCLAR YA'; }
            if (samp === 2 && pilot) { pilot.skipNext(); return 'SALTAR'; }
            if (samp === 3 && window.djBass) { window.djBass.toggleBassMode(); return 'MODO BAJO'; }
        }
        const sp = sampShift >= 0 ? sampShift : samp;
        if (sp >= 0) {
            if (sp === 0 && pilot) { pilot.setEnabled(!pilot.isEnabled()); return 'PILOTO on/off'; }
            if (sp === 1) { dk.echoOut(id, { beats: 1, fadeBeats: 2 }); return `ECO DE SALIDA ${id}`; }
            if (sp === 2) { dk.beatJump(id, -4); return `Salto −4 compases ${id}`; }
            if (sp === 3) { dk.beatJump(id, 4); return `Salto +4 compases ${id}`; }
        }
        switch (d1) {
            case 0x0B: dk.togglePlay(id); return `PLAY ${id}`;
            case 0x47: dk.togglePlay(id); return `PLAY ${id}`;
            case 0x48: dk.seek(id, 0); return `Inicio del tema ${id}`;
            case 0x58: dk.setSync(id, !dk.D[id].sync); return `SYNC ${id}`;
            case 0x5C: dk.setSync(id, false); dk.cancelGlide(id); engine.deck(id).setPitch(0); return `Tempo original ${id}`;
            case 0x12: if (shift) { dk.beatJump(id, -dk.jumpBars()); return `Salto atrás ${id}`; } dk.loopResize(id, 0.5); return `Loop ½ ${id}`;
            case 0x13: if (shift) { dk.beatJump(id, dk.jumpBars()); return `Salto adelante ${id}`; } dk.loopResize(id, 2); return `Loop ×2 ${id}`;
            case 0x14:
                if (shift) { if (pilot) pilot.toggleExtender(); return 'EXTENDER'; }
                if (dk.loopActive(id)) { if (dk.exitButton) dk.exitButton(id); else dk.loopExit(id); } else if (dk.loopButton) dk.loopButton(id, 1); else dk.loopBars(id, 1);
                return `LOOP ${id}`;
            case 0x59: return `Modo de pads ${id}`;
        }
        return null;
    }

    // Jog: sonando = frenar/acelerar según la velocidad del giro; parado = buscar
    function jog(id, ticks, fast, platter) {
        const dk = D();
        if (!dk || !dk.hasTrack(id) || !ticks) return;
        const sens = settings.jogSens || 1;
        if (dk.isPlaying(id) && !fast) {
            const amount = clamp(Math.abs(ticks) * 0.006 * sens * (platter ? 1.6 : 1), 0.008, 0.12);
            dk.nudgeStart(id, Math.sign(ticks), amount);
            clearTimeout(jogTimers[id]);
            jogTimers[id] = setTimeout(() => dk.nudgeEnd(id), 90);
        } else {
            const step = fast ? 0.35 : 0.012;
            dk.seek(id, dk.pos(id) + ticks * step * sens, { keepLoop: true });
        }
    }

    // -------------------------------------------------------------------------
    // Luces
    // -------------------------------------------------------------------------
    function led(p, st, note, on) {
        if (!p.output) return;
        const k = `${p.input.id}:${st}:${note}`;
        const v = on ? 1 : 0;
        if (leds[k] === v) return;
        leds[k] = v;
        try { p.output.send([st, note, on ? 0x7F : 0x00]); } catch (e) { /* puerto cerrado */ }
    }

    function updateLeds() {
        const dk = D();
        if (!dk || !ports.size) return;
        const pilot = window.djPilot;
        ports.forEach(p => {
            if (!p.wego || !p.output) return;
            ['A', 'B'].forEach((id, ch) => {
                const st = 0x90 | ch;
                const d = dk.D[id];
                const playing = dk.isPlaying(id);
                led(p, st, 0x0B, playing);
                led(p, st, 0x0C, !playing && dk.hasTrack(id));
                led(p, st, 0x58, !!d.sync);
                led(p, st, 0x14, !!d.loop);
                [0x2E, 0x2F, 0x30, 0x31].forEach((n, i) => led(p, st, n, d.cues.some(c => c.slot === i)));
                led(p, st, 0x3C, !!(pilot && pilot.extending()));
                led(p, st, 0x3E, !!(pilot && pilot.transition()));
                led(p, st, 0x40, false);
                led(p, st, 0x42, engine.ready && engine.state.bassMode === 'off');
                if (engine.ready) {
                    const ed = engine.deck(id);
                    led(p, 0x96, id === 'A' ? 0x54 : 0x55, ed.state.cue);
                    const fx = 0x94 + ch;
                    led(p, fx, 0x43, ed.state.echo);
                    led(p, fx, 0x44, ed.state.reverb);
                    led(p, fx, 0x45, engine.state.bassMode === 'off');
                }
            });
        });
    }

    // -------------------------------------------------------------------------
    // Monitor MIDI (para revisar qué manda el controlador)
    // -------------------------------------------------------------------------
    let monitorOpen = false;
    function buildMonitor() {
        const el = document.createElement('div');
        el.id = 'midi-monitor';
        el.className = 'midi-monitor glass';
        el.innerHTML = `
            <div class="mm-head"><b><i class="fa-solid fa-plug"></i> CONTROLADOR MIDI</b>
                <button type="button" class="mx-btn" id="mm-close"><i class="fa-solid fa-xmark"></i></button></div>
            <div class="mm-ports" id="mm-ports"></div>
            <div class="mm-opts">
                <label>Mapa <select id="mm-profile"><option value="auto">Automático (DDJ-WeGO si se detecta)</option><option value="wego3">DDJ-WeGO3 siempre</option><option value="none">Ninguno (solo MIDI LEARN)</option></select></label>
                <label><input type="checkbox" id="mm-invert"> Invertir tempo</label>
                <label>Jog <input type="range" id="mm-jog" min="0.3" max="3" step="0.1"></label>
            </div>
            <div class="mm-help">Mové o apretá algo en el controlador: abajo aparece el mensaje y qué hizo. Si algo no responde, usá <b>MIDI LEARN</b> en la consola (las asignaciones aprendidas tienen prioridad).</div>
            <div class="mm-log" id="mm-log"></div>`;
        document.body.appendChild(el);
        el.querySelector('#mm-close').addEventListener('click', () => toggleMonitor(false));
        const prof = el.querySelector('#mm-profile');
        prof.value = settings.profile;
        prof.addEventListener('change', () => { settings.profile = prof.value; saveSettings(); scan(); });
        const inv = el.querySelector('#mm-invert');
        inv.checked = !!settings.invertPitch;
        inv.addEventListener('change', () => { settings.invertPitch = inv.checked; saveSettings(); });
        const jg = el.querySelector('#mm-jog');
        jg.value = String(settings.jogSens);
        jg.addEventListener('input', () => { settings.jogSens = parseFloat(jg.value); saveSettings(); });
        const b = document.getElementById('midi-status');
        if (b) { b.style.cursor = 'pointer'; b.title = 'Ver el controlador y los mensajes MIDI'; b.addEventListener('click', () => toggleMonitor()); }
    }
    function toggleMonitor(on) {
        monitorOpen = on === undefined ? !monitorOpen : !!on;
        const el = document.getElementById('midi-monitor');
        if (el) el.classList.toggle('open', monitorOpen);
        renderMonitor();
    }
    function renderMonitor() {
        if (!monitorOpen) return;
        const pe = document.getElementById('mm-ports');
        if (pe && midiError === 'unsupported') pe.innerHTML = '<div>Este navegador no tiene MIDI: abrí DJ Palooza en Chrome o Edge.</div>';
        else if (pe && midiError) {
            pe.innerHTML = `<div>Chrome no dio permiso para usar el controlador (${escapeHtml(midiError)}). Tocá el candado o el ícono de la izquierda de la barra de direcciones → <b>Dispositivos MIDI</b> → <b>Permitir</b>, y después <button type="button" class="mx-btn" id="mm-retry">Reintentar</button></div>`;
            const r = document.getElementById('mm-retry');
            if (r) r.addEventListener('click', init);
        } else if (pe) pe.innerHTML = ports.size
            ? Array.from(ports.values()).map(p => `<div>${escapeHtml(p.input.name)} · ${p.wego ? 'mapa DDJ-WeGO' : 'solo MIDI LEARN'} · luces: ${p.output ? 'sí' : 'no'}</div>`).join('')
            : '<div>No hay controladores conectados. Enchufá el DDJ-WeGO por USB (no hace falta internet ni drivers extra).</div>';
        const le = document.getElementById('mm-log');
        if (le) le.innerHTML = monitor.slice(0, 40).map(m => `<div><span>${m.t.toLocaleTimeString()}</span> <code>${m.msg}</code> <b>${escapeHtml(m.label)}</b></div>`).join('');
    }
    const escapeHtml = t => String(t || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    // Para pruebas sin el controlador: inyecta un mensaje como si viniera del WeGO
    function simulate(bytes, name = 'DDJ-WeGO3 (simulado)') {
        const fake = { input: { id: 'sim', name }, output: null, wego: isWego(name) };
        onMessage(fake, Uint8Array.from(bytes));
        return monitor[0];
    }

    window.djController = { simulate, toggleMonitor, settings, ports: () => Array.from(ports.values()).map(p => ({ name: p.input.name, wego: p.wego, leds: !!p.output })) };
    document.addEventListener('DOMContentLoaded', () => {
        buildMonitor();
        init();
        setInterval(updateLeds, 100);
    });
})();
