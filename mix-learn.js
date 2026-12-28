// =============================================================================
// DJ PALOOZA — El piloto aprende tus mezclas (aprendizaje por imitación)
// -----------------------------------------------------------------------------
// GRABAR: cuando mezclás a mano (WeGO o pantalla, sin que el piloto esté
// mezclando) se graba lo que hacés con el crossfader, los faders, el EQ, los
// kills, el filtro, el eco/reverb y los loops, medido en beats desde el compás
// en que se empezó a escuchar el tema que entra. También dónde arrancaste el
// tema nuevo (respecto de su compás de entrada) y cuántos compases antes de la
// salida del otro empezaste. Cuando el tema que sale deja de sonar y terminás
// de acomodar el nuevo, la mezcla queda guardada en la biblioteca (library.db).
//
// REPETIR: con ESTILO "Como vos" (o "Automático" si hay una tuya para un caso
// parecido) el piloto elige tu mezcla más parecida al pase que viene: el mismo
// par de temas primero, después la diferencia de tempo, de tono y de energía.
// La toca sobre los temas nuevos a tempo y en fase. El que sale se maneja
// relativo a cómo está (sin saltos de volumen); el que entra arranca con tu
// misma preparación. No inventa mezclas: copia tus decisiones.
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const D = () => window.djDecks;
    const app = () => window.djApp || {};
    const pilot = () => window.djPilot || null;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const other = id => (id === 'A' ? 'B' : 'A');
    const side = id => (id === 'A' ? 0 : 1);
    const r3 = v => Math.round(v * 1000) / 1000;
    const r4 = v => Math.round(v * 10000) / 10000;
    const escapeHtml = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const loadJson = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };

    const FORMAT = 1;
    const PREFS_KEY = 'dj_palooza_learn';
    const USED_KEY = 'dj_palooza_learn_used';
    const prefs = Object.assign({ learn: true }, loadJson(PREFS_KEY) || {});
    const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    const used = loadJson(USED_KEY) || {};     // id de mezcla -> cuándo la usó el piloto por última vez

    const CONT = ['fader', 'hi', 'mid', 'low', 'filter'];   // controles continuos de cada deck
    const KILLS = ['killHi', 'killMid', 'killLow'];
    const NEUTRAL = { hi: 0.5, mid: 0.5, low: 0.5, filter: 0 };
    const AUDIBLE = 0.02;      // ganancia desde la que un deck se escucha (−34 dB)
    const MAX_BEATS = 64 * 4;  // más de 64 compases no es una mezcla: son dos temas sonando juntos
    const TAIL_BEATS = 32;     // después de que se va el que sale: hasta 8 compases de ajustes del nuevo
    const TAIL_QUIET = 8;      // ...o hasta 2 compases sin tocar nada
    const HOLD = 0.12;         // beats: si un control estuvo quieto más que esto, lo que sigue es un escalón
    const MATCH = 1.6;         // distancia máxima para que Automático use una mezcla tuya

    // -------------------------------------------------------------------------
    // Mezclador: ganancias como las calcula el motor
    // -------------------------------------------------------------------------
    function eqGain(k) {
        if (k <= 0.001) return 0;
        if (k < 0.5) return Math.pow(10, (-40 * Math.pow(1 - k / 0.5, 1.6)) / 20);
        return Math.pow(10, (6 * ((k - 0.5) / 0.5)) / 20);
    }
    // Crossfader en "rol" (0 = todo el que sale, 1 = todo el que entra) → [sale, entra]
    function xfGains(x, curve) {
        if (curve === 'linear') return [1 - x, x];
        if (curve === 'sharp') {
            const c = 0.06;
            return [clamp(x >= 1 - c ? (1 - x) / c : 1, 0, 1), clamp(x <= c ? x / c : 1, 0, 1)];
        }
        return [Math.cos(x * Math.PI / 2), Math.cos((1 - x) * Math.PI / 2)];
    }
    // Cuánto se escucha un deck en el master (crossfader × fader × EQ)
    function gainOf(id) {
        const ed = engine.ready && engine.deck(id);
        if (!ed) return 0;
        const s = ed.state;
        const eq = Math.max(s.killHi ? 0 : eqGain(s.hi), s.killMid ? 0 : eqGain(s.mid), s.killLow ? 0 : eqGain(s.low));
        return engine.crossfaderGains()[side(id)] * s.fader * s.fader * Math.min(1, eq);
    }
    const loopBarsOf = id => { const L = D().loopActive(id); return L ? L.bars : 0; };
    function snapDeck(id) {
        const s = engine.deck(id).state;
        return {
            fader: s.fader, hi: s.hi, mid: s.mid, low: s.low, filter: s.filter,
            killHi: !!s.killHi, killMid: !!s.killMid, killLow: !!s.killLow, echo: !!s.echo, reverb: !!s.reverb,
            loop: loopBarsOf(id)
        };
    }
    function lastBarOf(id) {
        const d = D(), g = d.deckGrid(id), dur = d.D[id].el.duration || 0;
        return Math.max(2, Math.floor((dur - g.offset) / g.bar) + 1); // compás que empieza justo al final
    }
    function say(text) {
        const p = pilot();
        if (p && p.say) p.say(text);
        else if (app().status) app().status(text);
    }

    // Valor de un carril [[beat, valor], ...] en el beat b (interpolado; dos puntos en el mismo beat = escalón)
    function valueAt(L, b) {
        if (!L || !L.length) return null;
        const n = L.length;
        if (b <= L[0][0]) return L[0][1];
        if (b >= L[n - 1][0]) return L[n - 1][1];
        let lo = 0, hi = n - 1;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m][0] <= b) lo = m; else hi = m; }
        const [x0, y0] = L[lo], [x1, y1] = L[hi];
        return x1 <= x0 ? y1 : y0 + ((y1 - y0) * (b - x0)) / (x1 - x0);
    }

    // Simplificación de un carril (Ramer-Douglas-Peucker sobre el tiempo): conserva la forma y los escalones
    function simplify(pts, eps) {
        if (pts.length <= 2) return pts;
        const keep = new Uint8Array(pts.length);
        keep[0] = keep[pts.length - 1] = 1;
        const stack = [[0, pts.length - 1]];
        while (stack.length) {
            const [a, b] = stack.pop();
            const [x0, y0] = pts[a], [x1, y1] = pts[b];
            let idx = -1, dmax = 0;
            for (let i = a + 1; i < b; i++) {
                const [x, y] = pts[i];
                const yl = x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
                const dd = Math.abs(y - yl);
                if (dd > dmax) { dmax = dd; idx = i; }
            }
            if (dmax > eps) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
        }
        return pts.filter((_, i) => keep[i]);
    }

    // -------------------------------------------------------------------------
    // Grabación
    // -------------------------------------------------------------------------
    let rec = null;          // { phase: 'pending' | 'mix' | 'tail', ... }
    let lastLearned = null;  // { id, at }
    let lastWhy = '';        // por qué no se guardó la última

    const automating = () => { const p = pilot(); return !!(p && p.automating && p.automating()); };
    const xRole = (O, x) => (O === 'A' ? x : 1 - x);

    // Reloj de beats del que sale (integra su tempo: no le afectan los loops ni los saltos)
    function monoAt(r, now) { return r.mono + ((now - r.clockAt) * r.bpm) / 60000; }
    function advance(r, now) {
        r.mono = monoAt(r, now);
        r.clockAt = now;
        const b = D().effectiveBpm(r.O);
        if (b > 0) r.bpm = b;
    }

    function newPending(O, I, now) {
        const d = D();
        return {
            phase: 'pending', O, I, tO: d.D[O].track, tI: d.D[I].track,
            mono: 0, clockAt: now, bpm: d.effectiveBpm(O) || 120,
            base: { xf: xRole(O, engine.state.crossfader), OUT: snapDeck(O), IN: snapDeck(I) },
            ev: [], loopSeen: { OUT: loopBarsOf(O), IN: loopBarsOf(I) }
        };
    }

    function push(r, now, key, v) {
        const c = r.coal;
        // Controles de 14 bits (WeGO3): el MSB llega un instante antes que el LSB y deja un escalón
        // grueso en el medio. Lo que llega del mismo control en unos pocos ms es un solo punto.
        if (c && c.key === key && now - c.at < 6 && r.ev[r.ev.length - 1] === c.ev) c.ev[2] = v;
        else {
            const ev = [monoAt(r, now), key, v];
            r.ev.push(ev);
            r.coal = key === 'xf' || CONT.includes(key.split('.')[1]) ? { key, at: now, ev } : null;
            if (r.ev.length > 20000) r.ev.splice(0, 5000);
        }
        if (r.phase === 'tail' && (key === 'xf' || key.startsWith('IN.'))) r.lastTouch = now;
    }

    function onEngineChange(e) {
        const r = rec;
        if (!r || !e || automating()) return;
        const now = performance.now();
        if (e.param === 'crossfader') { push(r, now, 'xf', xRole(r.O, engine.state.crossfader)); return; }
        if (e.deck !== r.O && e.deck !== r.I) return;
        const role = e.deck === r.O ? 'OUT' : 'IN';
        const s = engine.deck(e.deck).state;
        if (CONT.includes(e.param)) push(r, now, `${role}.${e.param}`, s[e.param]);
        else if (KILLS.includes(e.param)) push(r, now, `${role}.${e.param}`, !!s[e.param]);
        else if (e.param === 'echo') {
            const beatSec = 60 / (D().effectiveBpm(e.deck) || 120);
            push(r, now, `${role}.echo`, { on: !!s.echo, beats: r3((s.echoTime || 0.5) / beatSec), fb: r3(s.echoFb || 0.55) });
        } else if (e.param === 'reverb') push(r, now, `${role}.reverb`, !!s.reverb);
        else if (e.param === 'beatfx') {
            const f = s.fx || {};
            push(r, now, `${role}.fx`, { type: f.type, on: !!f.on, beats: f.beats, depth: r3(f.depth || 0) });
        }
    }

    function pollLoops(r, now) {
        ['OUT', 'IN'].forEach(role => {
            const bars = loopBarsOf(role === 'OUT' ? r.O : r.I);
            if (bars === r.loopSeen[role]) return;
            r.loopSeen[role] = bars;
            push(r, now, bars ? `${role}.loop` : `${role}.loopExit`, bars);
        });
    }

    function applyEv(state, ev) {
        const key = ev[1];
        if (key === 'xf') { state.xf = ev[2]; return; }
        const [role, p] = key.split('.');
        const s = state[role];
        if (!s) return;
        if (p === 'echo') s.echo = !!(ev[2] && ev[2].on);
        else if (p === 'loop') s.loop = ev[2];
        else if (p === 'loopExit') s.loop = 0;
        else s[p] = ev[2];
    }
    const cloneState = s => ({ xf: s.xf, OUT: Object.assign({}, s.OUT), IN: Object.assign({}, s.IN) });

    // En espera se guardan los últimos 16 compases de movimientos; lo anterior se pliega al estado base
    function foldOld(r) {
        const keep = r.mono - 64;
        let i = 0;
        while (i < r.ev.length && r.ev[i][0] < keep) applyEv(r.base, r.ev[i++]);
        if (i) r.ev.splice(0, i);
    }

    function drop(why) {
        if (rec && (rec.phase === 'mix' || rec.phase === 'tail') && why) {
            lastWhy = why;
            say(`No aprendí esa mezcla: ${why}`);
        }
        rec = null;
    }

    function tick() {
        const now = performance.now();
        const d = D(), st = app().state ? app().state() : null;
        if (!prefs.learn || !engine.ready || !d || !st || automating()) {
            if (rec) drop(prefs.learn && automating() ? 'el piloto tomó la mezcla' : null);
            render();
            return;
        }
        if (!rec || rec.phase === 'pending') {
            const O = st.activeDeck, I = other(O);
            const ready = d.isPlaying(O) && d.hasTrack(I) && d.D[O].track && d.D[I].track;
            if (!ready) { rec = null; render(); return; }
            if (rec && (rec.O !== O || rec.tO !== d.D[O].track || rec.tI !== d.D[I].track)) rec = null;
            if (!rec) rec = newPending(O, I, now);
            advance(rec, now);
            pollLoops(rec, now);
            foldOld(rec);
            if (d.isPlaying(I) && gainOf(I) >= AUDIBLE && gainOf(O) >= AUDIBLE) startMix(rec, now);
            render();
            return;
        }
        const r = rec;
        advance(r, now);
        pollLoops(r, now);
        if (r.phase === 'mix') stepMix(r, now);
        else if (r.phase === 'tail') stepTail(r, now);
        render();
    }

    // Empezó a escucharse el que entra: t = 0 es el 1 del compás del que sale
    function startMix(r, now) {
        const d = D();
        if (!d.deckGrid(r.O).analyzed || !d.deckGrid(r.I).analyzed) {
            if (!r.warned) { r.warned = true; say('No puedo aprender esta mezcla: falta analizar el tempo de algún tema'); }
            return;
        }
        const bO = d.beatPos(r.O);
        const into = bO - Math.floor(bO / 4) * 4;
        r.mono0 = r.mono - into;
        r.outBeat0 = bO - into;
        r.outBar0 = Math.round(r.outBeat0 / 4) + 1;
        const ratio = (d.effectiveBpm(r.I) || r.bpm) / r.bpm;
        r.inBeat0 = d.beatPos(r.I) - into * ratio;
        r.maxOut = bO;
        r.ratios = [];
        r.endMono = null; r.endByPause = false; r.inQuiet = null;
        r.ctx = pilot() && pilot().context ? pilot().context(r.O, r.I) : {};
        r.lastBar = lastBarOf(r.O);
        // La salida como la calcula el piloto (la del setlist, o la analizada si cae después del final)
        r.exitBar = Math.min(app().exitBarOf ? app().exitBarOf(r.tO) : r.lastBar - 1, r.lastBar - 1);
        r.entryBar = Math.max(1, parseInt(r.tI.entryBar) || 1);
        r.curve = engine.state.xfaderCurve;
        r.phase = 'mix';
    }

    function stepMix(r, now) {
        const d = D();
        r.maxOut = Math.max(r.maxOut, d.beatPos(r.O));
        if (r.ratios.length < 6000) r.ratios.push((d.effectiveBpm(r.I) || r.bpm) / r.bpm);
        if (!d.isPlaying(r.I)) { drop('paraste el tema que entraba'); return; }
        if (r.mono - r.mono0 > MAX_BEATS) { drop('los dos temas sonaron juntos más de 64 compases'); return; }
        const outOn = d.isPlaying(r.O) && gainOf(r.O) >= AUDIBLE;
        if (!outOn) {
            if (r.endMono === null) { r.endMono = r.mono; r.endByPause = !d.isPlaying(r.O) && gainOf(r.O) >= AUDIBLE; }
            if (r.mono - r.endMono >= 1 || !d.isPlaying(r.O)) { r.phase = 'tail'; r.lastTouch = now; return; }
        } else r.endMono = null;
        // Arranque en falso: el que entra se volvió a ir 2 compases y el otro sigue
        if (gainOf(r.I) < AUDIBLE) {
            if (r.inQuiet === null) r.inQuiet = r.mono;
            else if (r.mono - r.inQuiet > 8) r.phase = 'pending';
        } else r.inQuiet = null;
    }

    function stepTail(r, now) {
        const d = D();
        // Volviste a subir el que salía: la mezcla sigue
        if (d.isPlaying(r.O) && gainOf(r.O) >= AUDIBLE && d.D[r.O].track === r.tO) { r.phase = 'mix'; r.endMono = null; return; }
        const quietMs = (TAIL_QUIET * 60000) / r.bpm;
        if (r.mono - r.endMono >= TAIL_BEATS || now - r.lastTouch > quietMs || !d.isPlaying(r.I) || d.D[r.O].track !== r.tO) finalize(r);
    }

    function finalize(r) {
        rec = null;
        let tpl = null;
        try { tpl = buildTemplate(r); } catch (e) { console.error('No se pudo armar la mezcla aprendida:', e); }
        if (tpl) save(tpl);
    }

    function trackInfo(id, t) {
        const d = D();
        const libId = d.libIdFor(t);
        const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
        return {
            id: libId || null, title: t.title || '', artist: t.artist || '',
            bpm: r3(d.gridFor(t, d.D[id]).bpm), camelot: (lib && lib.camelot) || t.key || '', energy: (lib && lib.energy) || null
        };
    }

    function buildTemplate(r) {
        const endBeatRaw = Math.max(0, r.endMono - r.mono0);
        // Si lo cortaste con pausa (con el volumen arriba), el corte cae en el cuarto de beat más cercano
        const endB = r.endByPause ? Math.round(endBeatRaw * 4) / 4 : endBeatRaw;
        const tailEnd = Math.min(r.mono - r.mono0, endB + TAIL_BEATS);
        // Estado en t = 0 y lo que pasó después
        const st = cloneState(r.base);
        const after = [];
        r.ev.forEach(ev => {
            const b = ev[0] - r.mono0;
            if (b < 0) applyEv(st, ev);
            else if (b <= tailEnd + 1e-6) after.push([b, ev[1], ev[2]]);
        });
        const lanes = {}, events = [];
        const isCont = key => key === 'xf' || CONT.includes(key.split('.')[1]);
        lanes.xf = [[0, st.xf]];
        ['OUT', 'IN'].forEach(role => CONT.forEach(p => { lanes[`${role}.${p}`] = [[0, st[role][p]]]; }));
        ['OUT', 'IN'].forEach(role => { if (st[role].loop) events.push([0, `${role}.loop`, st[role].loop]); });
        after.forEach(([b, key, v]) => {
            // Después de su salida, lo que se toca en el que salió es para el tema que viene
            if (b > endB && key.startsWith('OUT.')) return;
            if (isCont(key)) {
                const L = lanes[key];
                const last = L[L.length - 1];
                if (b - last[0] > HOLD) L.push([b, last[1]]);
                L.push([b, v]);
            } else events.push([b, key, v]);
        });
        Object.keys(lanes).forEach(key => {
            const L = lanes[key];
            const p = key === 'xf' ? 'xf' : key.split('.')[1];
            const lastV = L[L.length - 1][1];
            // Perilla al centro con la imprecisión del detent → centro exacto
            let fin = lastV;
            if (p in NEUTRAL && Math.abs(lastV - NEUTRAL[p]) < (p === 'filter' ? 0.05 : 0.03)) fin = NEUTRAL[p];
            const endAt = Math.max(L[L.length - 1][0], key.startsWith('OUT.') ? endB : tailEnd);
            if (fin !== lastV || L[L.length - 1][0] < endAt) L.push([endAt, fin]);
            let S = simplify(L, p === 'filter' ? 0.012 : 0.006).map(([b, v]) => [r3(b), r4(v)]);
            if (S.every(pt => pt[1] === S[0][1])) S = [S[0]]; // quieto: un solo valor
            lanes[key] = S;
        });
        const dev = r.ratios.map(x => Math.abs(x - 1)).sort((a, b) => a - b);
        const synced = dev.length ? dev[Math.floor(dev.length / 2)] < 0.004 : true;
        const inBar0 = Math.round(r.inBeat0 / 4) + 1;
        const anchor = inBar0 <= 2 && r.entryBar > 2 ? 'start' : 'entry';
        const pickKeys = s => ({ killHi: !!s.killHi, killMid: !!s.killMid, killLow: !!s.killLow, echo: !!s.echo, reverb: !!s.reverb });
        const tpl = {
            v: FORMAT,
            from: trackInfo(r.O, r.tO), to: trackInfo(r.I, r.tI),
            ctx: r.ctx || {}, synced, curve: r.curve, bpm: r3(r.bpm),
            bars: r3(endB / 4), tailBeats: r3(Math.max(0, tailEnd - endB)),
            out: { barsToExit: r.exitBar - r.outBar0, barsToEnd: r.lastBar - r.outBar0, spanBars: r3(Math.max(0, r.maxOut - r.outBeat0) / 4) },
            inn: { anchor, bars: anchor === 'start' ? inBar0 - 1 : inBar0 - r.entryBar, phase: r3(r.inBeat0 - (inBar0 - 1) * 4) },
            start: { OUT: pickKeys(st.OUT), IN: pickKeys(st.IN) },
            lanes,
            events: events.map(([b, k, v]) => [r3(b), k, v])
        };
        tpl.summary = summarize(tpl);
        return tpl;
    }

    // -------------------------------------------------------------------------
    // Resumen de una mezcla (para mostrarla y para saber cuándo pasan los graves)
    // -------------------------------------------------------------------------
    function simAt(t, b) {
        const s = { xf: valueAt(t.lanes.xf, b), OUT: {}, IN: {} };
        ['OUT', 'IN'].forEach(role => {
            CONT.forEach(p => { s[role][p] = valueAt(t.lanes[`${role}.${p}`], b); });
            KILLS.forEach(k => { s[role][k] = !!((t.start && t.start[role]) || {})[k]; });
        });
        t.events.forEach(([eb, key, v]) => {
            if (eb > b) return;
            const [role, p] = key.split('.');
            if (KILLS.includes(p)) s[role][p] = !!v;
        });
        return s;
    }
    function bassOf(s, role, curve) {
        const g = xfGains(s.xf, curve)[role === 'OUT' ? 0 : 1];
        const k = s[role];
        return g * k.fader * k.fader * (k.killLow ? 0 : eqGain(k.low));
    }
    const laneRange = L => (L && L.length ? Math.max(...L.map(p => p[1])) - Math.min(...L.map(p => p[1])) : 0);

    function summarize(t) {
        const total = t.bars * 4;
        let swapBeat = total;
        for (let b = 0; b <= total + 1e-9; b += 0.125) {
            const s = simAt(t, b);
            if (bassOf(s, 'IN', t.curve) >= bassOf(s, 'OUT', t.curve)) { swapBeat = b; break; }
        }
        const how = [];
        if (laneRange(t.lanes.xf) > 0.35) how.push('crossfader');
        if (Math.max(laneRange(t.lanes['IN.fader']), laneRange(t.lanes['OUT.fader'])) > 0.35) how.push('faders');
        const bass = Math.max(laneRange(t.lanes['IN.low']), laneRange(t.lanes['OUT.low'])) > 0.2 || t.events.some(e => /killLow$/.test(e[1]));
        const filter = Math.max(laneRange(t.lanes['IN.filter']), laneRange(t.lanes['OUT.filter'])) > 0.25;
        const echo = t.events.some(e => /\.echo$/.test(e[1]) && e[2] && e[2].on);
        const reverb = t.events.some(e => /\.reverb$/.test(e[1]) && e[2]);
        const fx = t.events.some(e => /\.fx$/.test(e[1]) && e[2] && e[2].on);
        const loop = t.events.some(e => /\.loop$/.test(e[1]));
        const parts = [t.bars < 1 ? 'corte' : `${Math.max(1, Math.round(t.bars))} comp.`];
        if (how.length) parts.push(how.join(' + '));
        if (bass && t.bars >= 1) parts.push(`graves en el compás ${Math.floor(swapBeat / 4) + 1}`);
        if (filter) parts.push('filtro');
        if (echo) parts.push('eco');
        if (reverb) parts.push('reverb');
        if (fx) parts.push('efectos');
        if (loop) parts.push('loop');
        if (!t.synced && t.bars >= 1) parts.push('sin sync');
        return { swapBeat: r3(swapBeat), how, bass, filter, echo, reverb, fx, loop, text: parts.join(' · ') };
    }

    // -------------------------------------------------------------------------
    // Mezclas guardadas (servidor)
    // -------------------------------------------------------------------------
    let mixes = [];
    let version = 0;
    let serverOk = true;
    const valid = m => m && m.v === FORMAT && m.lanes && m.out && m.inn && typeof m.bars === 'number' && Array.isArray(m.events);

    async function loadAll(tries = 3) {
        let res;
        try {
            res = await fetch('api/mixes');
        } catch (e) {
            // Sin conexión (el servidor ocupado o reiniciándose): se reintenta
            if (tries > 1) { setTimeout(() => loadAll(tries - 1), 2000); return; }
            serverOk = false;
            console.warn('Mezclas aprendidas no disponibles:', e.message);
            version++; renderList(); render();
            return;
        }
        try {
            const data = await res.json();
            if (!res.ok || !Array.isArray(data.mixes)) throw new Error(data.error || `HTTP ${res.status}`);
            mixes = data.mixes.filter(valid);
            serverOk = true;
        } catch (e) {
            serverOk = false; // servidor viejo (falta reiniciar server.py)
            console.warn('Mezclas aprendidas no disponibles:', e.message);
        }
        version++;
        renderList();
        render();
    }

    async function post(url, body) {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        let data = {};
        try { data = await res.json(); } catch (e) { /* sin cuerpo */ }
        if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
    }

    async function save(tpl) {
        try {
            const saved = await post('api/mixes', tpl);
            if (!valid(saved)) throw new Error('respuesta inválida');
            mixes.push(saved);
            version++;
            serverOk = true;
            lastWhy = '';
            lastLearned = { id: saved.id, at: performance.now() };
            say(`APRENDÍ TU MEZCLA: ${saved.summary.text} · ya son ${mixes.length}`);
        } catch (e) {
            serverOk = false;
            lastWhy = 'no se pudo guardar';
            say(`No pude guardar tu mezcla (${e.message}). Cerrá server.py y abrilo de nuevo`);
        }
        renderList();
        render();
    }

    async function remove(id) {
        try {
            await post('api/mixes/delete', { id });
            mixes = mixes.filter(m => m.id !== id);
            version++;
            say(`Mezcla olvidada · quedan ${mixes.length}`);
        } catch (e) { say(`No se pudo borrar la mezcla: ${e.message}`); }
        renderList();
        render();
    }

    async function setEnabled(id, on) {
        const m = mixes.find(x => x.id === id);
        if (!m) return;
        try {
            await post('api/mixes/update', { id, enabled: !!on });
            m.enabled = !!on;
            version++;
        } catch (e) { say(`No se pudo cambiar la mezcla: ${e.message}`); }
        renderList();
        render();
    }

    function markUsed(id) {
        used[id] = Date.now();
        try { localStorage.setItem(USED_KEY, JSON.stringify(used)); } catch (e) { /* lleno */ }
    }

    // -------------------------------------------------------------------------
    // Elegir tu mezcla más parecida al pase que viene
    // -------------------------------------------------------------------------
    // ctx: { bpmDiff (%), harm (0 = mismo tono), energyDelta, fromId, toId } (autopilot.context)
    function distance(m, ctx, maxSync) {
        const c = m.ctx || {};
        const diff = Math.abs(ctx.bpmDiff || 0);
        // Una mezcla larga sincronizada no se puede hacer con un salto de tempo grande
        if (m.bars >= 1 && m.synced && diff > maxSync) return Infinity;
        let dist = Math.abs(diff - Math.abs(c.bpmDiff || 0)) / 3;
        dist += ctx.harm == null || c.harm == null ? 0.3 : Math.abs(Math.min(ctx.harm, 5) - Math.min(c.harm, 5)) * 0.4;
        dist += ctx.energyDelta == null || c.energyDelta == null ? 0.2 : Math.abs(ctx.energyDelta - c.energyDelta) * 0.25;
        // El mismo pase que ya hiciste a mano (el show se repite): esa primero
        if (ctx.fromId && ctx.toId && m.from && m.to && m.from.id === ctx.fromId && m.to.id === ctx.toId) dist -= 3;
        else if (ctx.toId && m.to && m.to.id === ctx.toId) dist -= 0.4;
        return dist;
    }

    // fit(m, scale) → { mixStartBar, entryBar, bars, syncMode } o null si no entra en estos temas
    function choose(ctx, { maxSync = 6, strict = false, fit, forceId = null } = {}) {
        let list = mixes
            .filter(m => m.enabled !== false || m.id === forceId)
            .map(m => ({ m, dist: m.id === forceId ? -Infinity : distance(m, ctx, maxSync) }))
            .filter(x => x.dist < Infinity && (!strict || x.dist <= MATCH))
            .sort((a, b) => a.dist - b.dist);
        if (!list.length || !fit) return null;
        // Entre las casi igual de parecidas, primero la que hace más que no se usa (para no repetir siempre la misma)
        const best = list[0].dist;
        if (isFinite(best)) {
            const near = list.filter(x => x.dist <= best + 0.5).sort((a, b) => (used[a.m.id] || 0) - (used[b.m.id] || 0));
            list = near.concat(list.filter(x => !near.includes(x)));
        }
        for (const x of list) {
            for (const scale of [1, 0.5, 0.25]) {
                if (scale < 1 && x.m.bars * scale < 1) break; // un corte no se achica
                const p = fit(x.m, scale);
                if (p) return Object.assign(p, { tpl: x.m, scale, dist: x.dist });
            }
        }
        return null;
    }

    // -------------------------------------------------------------------------
    // Reproducir una mezcla tuya sobre dos temas (lo usa el piloto)
    // -------------------------------------------------------------------------
    // Apaga el efecto de beat del deck (si estaba puesto)
    function fxOff(id) {
        const dk = D();
        if (dk.fxState && dk.fxState(id).on) dk.setFx(id, { on: false });
    }

    function player(tpl, O, I, scale = 1) {
        const roleDeck = role => (role === 'IN' ? I : O);
        const lanes = tpl.lanes || {};
        const keys = Object.keys(lanes);
        const events = (tpl.events || []).slice().sort((a, b) => a[0] - b[0]);
        let ei = 0;
        const last = {};   // lo último que puso el piloto en cada control (para notar si lo tocás vos)
        const base = {};   // el que sale: cómo estaba en el compás de entrada
        let glide = null, xfFrom = null, inLoop = false;

        function read(key) {
            if (key === 'xf') return xRole(O, engine.state.crossfader);
            const [role, p] = key.split('.');
            const s = engine.deck(roleDeck(role)).state;
            return KILLS.includes(p) ? !!s[p] : s[p];
        }
        function write(key, v) {
            if (key === 'xf') {
                const x = xRole(O, v);
                if (app().setCrossfader) app().setCrossfader(x); else engine.setCrossfader(x);
            } else {
                const [role, p] = key.split('.');
                const ed = engine.deck(roleDeck(role));
                if (p === 'fader') { ed.setFader(v); if (window.updateDeckVolumes) window.updateDeckVolumes(); }
                else if (p === 'filter') ed.setFilter(v);
                else if (KILLS.includes(p)) ed.toggleKill(p.slice(4).toLowerCase(), !!v);
                else ed.setEq(p, v);
            }
            last[key] = read(key);
        }
        // El que sale se maneja relativo a cómo estaba: tu movimiento, sin saltos de volumen
        function outValue(key, v) {
            if (!(key in base)) return v;
            const p = key.split('.')[1];
            const v0 = valueAt(lanes[key], 0);
            if (p === 'fader') return v0 > 0.05 ? clamp((base[key] * v) / v0, 0, 1) : v;
            return clamp(base[key] + (v - v0), p === 'filter' ? -1 : 0, 1);
        }
        function applyEvent([, key, v]) {
            const [role, p] = key.split('.');
            const id = roleDeck(role);
            const ed = engine.deck(id);
            const dk = D();
            if (KILLS.includes(p)) write(key, !!v);
            else if (p === 'echo') {
                const on = !!(v && v.on);
                ed.setEcho(on, on ? { time: (60 / (dk.effectiveBpm(id) || 120)) * (v.beats || 0.5), feedback: v.fb } : {});
            } else if (p === 'reverb') ed.setReverb(!!v, 0.75);
            else if (p === 'fx') { if (v && dk.setFx) dk.setFx(id, { type: v.type, beats: v.beats, depth: v.depth, on: !!v.on }); }
            else if (p === 'loop' && v > 0) {
                const g = dk.deckGrid(id), L = dk.loopActive(id);
                if (L) dk.setLoop(id, L.start, L.start + v * g.bar, v);
                else { const s = dk.snapBeat(id, dk.pos(id), 'floor'); dk.setLoop(id, s, s + v * g.bar, v); }
                if (role === 'IN') inLoop = true;
            } else if (p === 'loopExit') dk.loopExit(id);
        }
        function at(beat, opts = {}) {
            const b = beat / scale;
            for (const key of keys) {
                if (opts.tail && key.startsWith('OUT.')) continue;
                let v = valueAt(lanes[key], b);
                if (v === null) continue;
                if (key.startsWith('OUT.')) v = outValue(key, v);
                if (last[key] === undefined || Math.abs(last[key] - v) > 0.0015) write(key, v);
            }
            while (ei < events.length && events[ei][0] <= b) {
                const e = events[ei++];
                if (opts.tail && e[1].startsWith('OUT.')) continue;
                applyEvent(e);
            }
        }
        return {
            tpl, scale,
            // Al preparar: el que entra queda como lo tenías vos, en silencio hasta su compás;
            // el crossfader va de a poco hasta donde lo tenías al empezar
            prepare(now, t0) {
                ['hi', 'mid', 'low', 'filter'].forEach(p => {
                    const v = valueAt(lanes[`IN.${p}`], 0);
                    write(`IN.${p}`, v === null ? NEUTRAL[p] : v);
                });
                const st = (tpl.start && tpl.start.IN) || {};
                KILLS.forEach(k => write(`IN.${k}`, !!st[k]));
                const ei0 = engine.deck(I);
                if (ei0.state.echo) ei0.setEcho(false);
                if (ei0.state.reverb) ei0.setReverb(false);
                fxOff(I);
                write('IN.fader', 0);
                xfFrom = read('xf');
                const to = valueAt(lanes.xf, 0);
                const barMs = (4 * 60000) / (D().effectiveBpm(O) || 120);
                if (to !== null && Math.abs(to - xfFrom) > 0.002) glide = { from: xfFrom, to, t0: now, t1: Math.max(now + 50, Math.min(t0 - 150, now + barMs)) };
                else last.xf = xfFrom;
            },
            preroll(now) {
                if (!glide) return;
                const k = clamp((now - glide.t0) / (glide.t1 - glide.t0), 0, 1);
                write('xf', glide.from + (glide.to - glide.from) * k);
                if (k >= 1) glide = null;
            },
            // En el compás de entrada
            begin() {
                glide = null;
                keys.forEach(key => { if (key.startsWith('OUT.')) base[key] = read(key); });
                at(0);
            },
            at,
            // ¿Tocaste algo de lo que maneja el piloto? Devuelve qué
            touched() {
                for (const key of Object.keys(last)) {
                    const v = read(key), l = last[key];
                    if (typeof l === 'boolean' ? v !== l : Math.abs(v - l) > 0.03) return key;
                }
                return null;
            },
            // Terminó: el que salió queda neutro para el tema que se cargue ahí
            finishOut() {
                const ed = engine.deck(O);
                ['hi', 'mid', 'low'].forEach(b => ed.setEq(b, 0.5));
                ed.setFilter(0);
                KILLS.forEach(k => ed.toggleKill(k.slice(4).toLowerCase(), false));
                if (ed.state.echo) ed.setEcho(false);
                if (ed.state.reverb) ed.setReverb(false);
                fxOff(O);
                Object.keys(last).forEach(k => { if (k.startsWith('OUT.')) delete last[k]; });
            },
            // Fin de los ajustes del que entra: si quedó un loop tuyo puesto, se suelta en su borde
            endTail() {
                if (inLoop && D().loopActive(I)) D().loopExit(I, true);
            },
            // Cancelada: el que sale vuelve a como estaba y el que entra queda neutro
            restore() {
                Object.keys(base).forEach(key => write(key, base[key]));
                ['hi', 'mid', 'low'].forEach(p => write(`IN.${p}`, 0.5));
                write('IN.filter', 0);
                KILLS.forEach(k => write(`IN.${k}`, false));
                if (xfFrom !== null && D().isPlaying(O)) write('xf', xfFrom);
            },
            // Tomaste el control: lo que no tocaste del que entra vuelve a neutro al terminar
            cleanupIn() {
                ['hi', 'mid', 'low', 'filter'].forEach(p => {
                    const key = `IN.${p}`;
                    if (key in last && Math.abs(read(key) - last[key]) < 0.01 && read(key) !== NEUTRAL[p]) write(key, NEUTRAL[p]);
                });
                KILLS.forEach(k => { const key = `IN.${k}`; if (last[key] === true && read(key) === true) write(key, false); });
            }
        };
    }

    // Estado de la grabación (para la línea del piloto)
    function recState() {
        if (!rec || (rec.phase !== 'mix' && rec.phase !== 'tail')) return null;
        const bar = Math.floor(Math.max(0, rec.mono - rec.mono0) / 4) + 1;
        return {
            phase: rec.phase, bar,
            text: rec.phase === 'tail' ? 'ya no suena el que sale: terminá de acomodar el nuevo' : `compás ${bar} · cuando deje de sonar el que sale, queda guardada`
        };
    }

    // -------------------------------------------------------------------------
    // Interfaz: APRENDER y la lista de tus mezclas
    // -------------------------------------------------------------------------
    let ui = null, panelOpen = false;

    function ago(sec) {
        if (!sec) return '';
        const s = Date.now() / 1000 - sec;
        if (s < 90) return 'recién';
        if (s < 3600) return `hace ${Math.round(s / 60)} min`;
        if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
        const d = new Date(sec * 1000);
        return `${d.getDate()}/${d.getMonth() + 1}`;
    }

    function buildUi() {
        const slot = document.getElementById('pl-learn-slot');
        if (!slot) return;
        slot.innerHTML = `
            <label class="pl-opt pl-check" title="Aprender tus mezclas a mano: después el piloto las repite (ESTILO Automático o Como vos)"><input type="checkbox" id="pl-learn"> APRENDER</label>
            <button type="button" class="pl-btn pl-mixes" id="pl-mixes" title="Tus mezclas aprendidas: probarlas, apagarlas u olvidarlas"><i class="fa-solid fa-graduation-cap"></i> <span id="pl-mixes-n">0</span></button>`;
        const chk = slot.querySelector('#pl-learn');
        chk.checked = !!prefs.learn;
        chk.addEventListener('change', () => { prefs.learn = chk.checked; savePrefs(); if (!prefs.learn) rec = null; renderList(); render(); });
        const btn = slot.querySelector('#pl-mixes');
        btn.addEventListener('click', () => togglePanel());
        const panel = document.createElement('div');
        panel.id = 'learn-panel';
        panel.className = 'learn-panel glass';
        document.body.appendChild(panel);
        panel.addEventListener('click', onPanelClick);
        panel.addEventListener('change', onPanelChange);
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && panelOpen) { togglePanel(false); e.stopPropagation(); }
        }, true);
        document.addEventListener('pointerdown', e => {
            if (panelOpen && !panel.contains(e.target) && !btn.contains(e.target)) togglePanel(false);
        }, true);
        window.addEventListener('resize', () => { if (panelOpen) position(); });
        ui = { chk, btn, n: slot.querySelector('#pl-mixes-n'), panel };
        render();
    }

    function togglePanel(on) {
        if (!ui) return;
        panelOpen = on === undefined ? !panelOpen : !!on;
        ui.panel.classList.toggle('open', panelOpen);
        ui.btn.classList.toggle('active', panelOpen);
        if (panelOpen) renderList();
    }

    function position() {
        const r = ui.btn.getBoundingClientRect();
        const w = Math.min(580, window.innerWidth - 16);
        ui.panel.style.width = `${w}px`;
        ui.panel.style.left = `${Math.round(clamp(r.left + r.width / 2 - w / 2, 8, window.innerWidth - w - 8))}px`;
        ui.panel.style.top = `${Math.round(r.bottom + 6)}px`;
    }

    function renderList() {
        if (!ui || !panelOpen) return;
        const newId = lastLearned && lastLearned.id;
        const rows = mixes.slice().reverse().map(m => {
            const s = m.summary || {};
            const from = (m.from && m.from.title) || '?', to = (m.to && m.to.title) || '?';
            return `<div class="lp-row${m.enabled === false ? ' off' : ''}" data-id="${m.id}">
                <label class="lp-use" title="Que el piloto la use"><input type="checkbox" data-act="use"${m.enabled === false ? '' : ' checked'}></label>
                <div class="lp-main"><div class="lp-name">${escapeHtml(from)} <i class="fa-solid fa-arrow-right"></i> ${escapeHtml(to)}</div>
                    <div class="lp-desc">${escapeHtml(s.text || '')} · ${ago(m.created)}${m.id === newId ? ' · <b>NUEVA</b>' : ''}</div></div>
                <button type="button" class="mx-btn lp-try" data-act="try" title="Probarla ya: MEZCLAR YA con esta mezcla">PROBAR</button>
                <button type="button" class="mx-btn lp-del" data-act="del" title="Olvidar esta mezcla"><i class="fa-solid fa-trash"></i></button>
            </div>`;
        }).join('');
        const foot = prefs.learn ? 'APRENDER prendido: cada mezcla que hagas a mano se guarda.' : 'APRENDER apagado: no se guardan mezclas nuevas.';
        ui.panel.innerHTML = `
            <div class="lp-head"><b><i class="fa-solid fa-graduation-cap"></i> MIS MEZCLAS</b>
                <span class="lp-sub">${mixes.length ? 'el piloto repite la más parecida a cada pase (ESTILO Automático o Como vos)' : ''}</span>
                <button type="button" class="mx-btn" data-act="close" title="Cerrar (Esc)"><i class="fa-solid fa-xmark"></i></button></div>
            ${serverOk ? '' : '<div class="lp-warn">El servidor no guarda mezclas: cerrá server.py y abrilo de nuevo.</div>'}
            ${rows ? `<div class="lp-list">${rows}</div>` : '<div class="lp-empty">Todavía no aprendí ninguna mezcla. Apagá el PILOTO (tecla P o SHIFT + pad 1) y mezclá a mano con el WeGO o en pantalla. Cuando el tema que sale deja de sonar, la mezcla queda guardada acá y el piloto la puede repetir.</div>'}
            <div class="lp-foot">${foot}${lastWhy ? ` Última sin guardar: ${escapeHtml(lastWhy)}.` : ''}</div>`;
        position();
    }

    function onPanelClick(e) {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const act = b.dataset.act;
        if (act === 'close') { togglePanel(false); return; }
        const row = b.closest('.lp-row');
        if (!row) return;
        const id = parseInt(row.dataset.id);
        if (act === 'del') {
            if (!b.classList.contains('confirm')) {
                b.classList.add('confirm');
                b.textContent = '¿OLVIDAR?';
                setTimeout(() => { if (b.isConnected) { b.classList.remove('confirm'); b.innerHTML = '<i class="fa-solid fa-trash"></i>'; } }, 3000);
                return;
            }
            remove(id);
        } else if (act === 'try') {
            const p = pilot();
            if (p && p.tryMix) p.tryMix(id);
            togglePanel(false);
        }
    }

    function onPanelChange(e) {
        const c = e.target.closest('[data-act="use"]');
        if (!c) return;
        setEnabled(parseInt(c.closest('.lp-row').dataset.id), c.checked);
    }

    function render() {
        if (!ui) return;
        const txt = String(mixes.length);
        if (ui.n.textContent !== txt) ui.n.textContent = txt;
        const recording = !!(rec && (rec.phase === 'mix' || rec.phase === 'tail'));
        ui.btn.classList.toggle('rec', recording);
        ui.btn.classList.toggle('fresh', !!lastLearned && performance.now() - lastLearned.at < 8000);
        if (ui.chk.checked !== !!prefs.learn) ui.chk.checked = !!prefs.learn;
    }

    window.djLearn = {
        prefs, choose, player, markUsed, recState, valueAt,
        count: () => mixes.filter(m => m.enabled !== false).length,
        list: () => mixes.slice(),
        get: id => mixes.find(m => m.id === id) || null,
        version: () => version,
        remove, setEnabled, reload: loadAll, togglePanel,
        setLearning(on) { prefs.learn = !!on; savePrefs(); if (!prefs.learn) rec = null; renderList(); render(); },
        _rec: () => rec // para las pruebas
    };

    engine.on('change', onEngineChange);
    document.addEventListener('DOMContentLoaded', () => {
        buildUi();
        loadAll();
        setInterval(tick, 40);
    });
})();
