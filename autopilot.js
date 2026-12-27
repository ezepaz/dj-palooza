// =============================================================================
// DJ PALOOZA — Piloto automático
// -----------------------------------------------------------------------------
// Mezcla sola el setlist respetando las frases (bloques de 4/8/16 compases) y
// el compás de salida/entrada de cada tema. Elige el estilo según tempo y tono:
//   MEZCLA : mezcla larga sincronizada con intercambio de graves en el compás del medio
//   FILTRO : tonos que chocan → mezcla corta escondida con filtros
//   ECO    : tempos muy distintos → el tema sale con eco a tempo y entra el otro en el 1
//   CORTE  : corte seco en el compás
// EXTENDER repite la frase actual sin cortes (para improvisar con el bajo) hasta
// que lo soltás; MEZCLAR YA arranca la mezcla en el próximo bloque de 4 compases;
// SALTAR deja el próximo tema para el final. Si movés el crossfader durante una
// mezcla, el piloto te deja el control y solo termina de acomodar todo.
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const D = () => window.djDecks;
    const app = () => window.djApp || {};
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const other = id => (id === 'A' ? 'B' : 'A');
    const side = id => (id === 'A' ? 0 : 1);

    const PREFS_KEY = 'dj_palooza_pilot';
    const prefs = Object.assign({
        enabled: true, style: 'auto', bars: 'auto', maxSync: 6,
        bassSwap: true, tempoReturn: true, continueSet: true, extendBars: 16
    }, (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch (e) { return {}; } })());
    const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    const STYLE_NAMES = { mezcla: 'MEZCLA', filtro: 'FILTRO', eco: 'ECO', corte: 'CORTE' };

    // Demora real del navegador entre play() y el sonido (se calibra sola en cada arranque en frío)
    let startLatency = clamp(parseFloat(localStorage.getItem('dj_palooza_start_latency')) || 0.04, 0.01, 0.15);
    let tr = null;        // transición en curso
    let plan = null;      // próxima mezcla calculada
    let ext = null;       // EXTENDER activo: { deck, auto, remaining (s), lastT }
    let preparedFor = -2; // índice del setlist para el que ya se preparó el deck libre
    let lastTick = performance.now();

    // -------------------------------------------------------------------------
    // Utilidades musicales
    // -------------------------------------------------------------------------
    function camelotOf(deckId) {
        const d = D(), tr0 = d.D[deckId].track;
        const libId = d.libIdFor(tr0);
        const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
        const v = (lib && lib.camelot) || (tr0 && tr0.key) || '';
        const m = /(\d{1,2})\s*([ABabmMdD])/.exec(v);
        if (!m) return null;
        return { n: parseInt(m[1]), l: /[aAmM]/.test(m[2]) ? 'A' : 'B' };
    }
    // 0 = mismo tono, 1 = vecino (±1 o relativo), 2 = aceptable, >2 = choca
    function harmonicDistance(a, b) {
        if (!a || !b) return null;
        const step = Math.min((a.n - b.n + 12) % 12, (b.n - a.n + 12) % 12);
        if (a.l === b.l) return step <= 1 ? step : step === 2 ? 2 : 3 + step;
        return step === 0 ? 1 : step === 1 ? 2 : 3 + step;
    }
    function sectionsOf(deckId) {
        const d = D();
        const libId = d.libIdFor(d.D[deckId].track);
        const b = libId && window.djBass ? window.djBass.cached(libId) : null;
        return b && b.data ? b.data.sections : null;
    }
    const barTime = (deckId, bar) => D().barTimeFor(D().D[deckId].track, bar, deckId);
    const rateOf = id => (engine.ready && engine.deck(id) ? engine.deck(id).getRate() : 1);

    // -------------------------------------------------------------------------
    // Plan de la próxima mezcla
    // -------------------------------------------------------------------------
    function chooseStyle(O, I) {
        if (prefs.style !== 'auto') return prefs.style;
        const d = D();
        const bpmO = d.effectiveBpm(O), bpmI = d.deckGrid(I).bpm;
        const diff = Math.abs(bpmO / bpmI - 1) * 100;
        if (diff > prefs.maxSync) return 'eco';
        const hd = harmonicDistance(camelotOf(O), camelotOf(I));
        if (hd !== null && hd > 2) return 'filtro';
        return 'mezcla';
    }

    function mixBarsFor(style, I, entryBar) {
        if (style === 'eco' || style === 'corte') return 0;
        if (prefs.bars !== 'auto') return parseInt(prefs.bars) || 16;
        if (style === 'filtro') return 8;
        // Mezcla tan larga como la intro del tema que entra (8 o 16 compases)
        const secs = sectionsOf(I);
        if (secs) {
            const g = D().deckGrid(I);
            const t = barTime(I, entryBar);
            const intro = secs.find(s => s[1] > t + 0.5);
            if (intro && intro[2] === 'INTRO') {
                const bars = Math.round((intro[1] - t) / g.bar);
                return bars >= 16 ? 16 : 8;
            }
        }
        return 16;
    }

    function computePlan() {
        const st = app().state ? app().state() : null;
        const d = D();
        if (!st || !d) return null;
        const O = st.activeDeck, I = other(O);
        if (!d.hasTrack(O) || !d.D[O].track) return null;
        const tO = d.D[O].track, tI = d.hasTrack(I) ? d.D[I].track : null;
        const gO = d.deckGrid(O);
        const dur = d.D[O].el.duration || 0;
        if (!dur) return null;
        const lastBar = Math.max(2, Math.floor((dur - gO.offset) / gO.bar) + 1); // compás que empieza justo al final
        // Salida efectiva (si la del setlist queda después del final, la analizada)
        let exitBar = app().exitBarOf ? app().exitBarOf(tO) : (parseInt(tO.exitBar) || lastBar - 1);
        if (exitBar > lastBar - 1) exitBar = lastBar - 1;
        const entryBar = tI ? (parseInt(tI.entryBar) || 1) : 1;
        const style = tI ? chooseStyle(O, I) : 'mezcla';
        const bars = tI ? mixBarsFor(style, I, entryBar) : 0;
        let mixStartBar = exitBar - bars;
        mixStartBar = Math.max(1, Math.floor((mixStartBar - 1) / 4) * 4 + 1); // al bloque de 4
        return {
            O, I, tO, tI, style, bars, exitBar, mixStartBar, entryBar,
            mixStartPos: barTime(O, mixStartBar), exitPos: barTime(O, exitBar),
            entryPos: tI ? barTime(I, entryBar) : 0
        };
    }

    // -------------------------------------------------------------------------
    // Transición
    // -------------------------------------------------------------------------
    function startTransition(p, t0, opts = {}) {
        const d = D();
        const { O, I } = p;
        if (!d.hasTrack(I) || d.isPlaying(I)) return false;
        const style = p.style;
        const synced = style === 'mezcla' || style === 'filtro';
        const beatMs = 60000 / d.effectiveBpm(O);
        const bars = opts.bars !== undefined ? opts.bars : p.bars;
        tr = {
            O, I, style, synced, bars, t0, beatMs,
            durMs: Math.max(1, bars) * 4 * beatMs * (bars ? 1 : 0),
            entryPos: p.entryPos, phase: 'preroll', manual: false, swapped: false,
            lastX: null, seeks: 0, holdUntil: 0, title: p.tI ? p.tI.title : ''
        };
        if (app().beginTransition) app().beginTransition(I);
        const eO = engine.deck(O), eI = engine.deck(I);
        // El que sale mantiene su tempo durante la mezcla (si venía volviendo a su
        // tempo original, se congela: así el compás de entrada cae donde se calculó)
        d.cancelGlide(O);
        // El que entra arranca en silencio (crossfader del lado del que sale)
        setX(side(O));
        eI.setFader(1);
        eI.setFilter(style === 'filtro' ? -0.65 : 0);
        eI.toggleKill('low', !!(prefs.bassSwap && synced && bars >= 4));
        eO.toggleKill('low', false);
        if (synced) {
            d.cancelGlide(I);
            if (!d.matchTempo(I, O)) { tr.synced = false; tr.style = 'eco'; tr.durMs = 0; }
        } else {
            d.cancelGlide(I);
            eI.setPitch(0);
        }
        // Posición de arranque para llegar justo al compás de entrada en t0
        const lead = Math.max(0, (t0 - performance.now()) / 1000);
        const startPos = p.entryPos - lead * rateOf(I);
        const play = () => {
            if (!tr || tr.I !== I) return;
            if (tr.waitStart) tr.coldStartAt = performance.now(); // arranque en frío: se mide la demora
            tr.holdUntil = performance.now() + 300; // el arranque se asienta antes de corregir
            tr.waitStart = false;
            if (app().setDeckPlaying) app().setDeckPlaying(I, true); else d.D[I].el.play();
            if (tr.synced) setTimeout(() => { if (tr && tr.I === I) d.setSync(I, true); }, 250);
        };
        if (startPos >= 0) {
            // Si estaba parado, arranca con la demora medida del navegador ya descontada
            const wasPlaying = d.isPlaying(I);
            d.seek(I, startPos + (wasPlaying ? 0 : startLatency * rateOf(I)), { compensate: true });
            play();
        }
        else {
            // La entrada está casi al principio del tema: arranca un poco más tarde
            d.seek(I, 0);
            tr.waitStart = true;
            setTimeout(play, Math.max(0, (-startPos / rateOf(I) - startLatency) * 1000));
        }
        status(`${STYLE_NAMES[tr.style]} → ${tr.title}`);
        return true;
    }

    function setX(x) {
        if (app().setCrossfader) app().setCrossfader(x);
        else engine.setCrossfader(x);
        if (tr) tr.lastX = engine.state.crossfader;
    }

    // Mientras todavía no se escucha, el que entra se lleva a la posición justa. Con SYNC: saltos
    // compensados para errores grandes (el ajuste fino lo hace el seguimiento de fase de los
    // decks). Sin SYNC (eco/corte): saltos para errores grandes y un ajuste fino de velocidad
    // (el motor lo hace por remuestreo cerca de velocidad 1: exacto y sin saltos, ver playAt),
    // que termina antes de que empiece el cruce.
    function alignIncoming(now) {
        const d = D();
        const I = tr.I;
        if (!d.isPlaying(I) || d.D[I].el.seeking || now < tr.holdUntil) return;
        const remain = (tr.t0 - now) / 1000;
        const rate = rateOf(I);
        const stopAt = tr.synced ? 0.45 : tr.beatMs / 1000 + 0.15; // eco/corte: el cruce arranca un beat antes
        if (remain < stopAt) { endNudge(I); return; }
        const target = tr.entryPos - remain * rate;
        const err = d.pos(I) - target;
        if (Math.abs(err) > (tr.synced ? 0.06 : 0.04)) {
            endNudge(I);
            if (remain > stopAt + 0.3) {
                d.seek(I, target, { keepLoop: true, compensate: true });
                tr.seeks++;
                tr.holdUntil = now + 300; // que se asiente antes de volver a medir
            }
            return;
        }
        if (tr.synced || !engine.ready) return;
        const corr = Math.abs(err) < 0.001 ? 0 : clamp(-err * 4, -0.06, 0.06);
        engine.deck(I).playAt(rate * (1 + corr));
        tr.nudging = corr !== 0;
    }
    function endNudge(I) {
        if (!tr || !tr.nudging || !engine.ready) return;
        tr.nudging = false;
        engine.deck(I).playAt(rateOf(I));
    }

    function stepTransition(now) {
        const d = D();
        const { O, I } = tr;
        const eO = engine.deck(O), eI = engine.deck(I);
        // El usuario pausó lo que sonaba: se cancela
        if (!d.isPlaying(O) && tr.phase === 'preroll') { abort('Se pausó el deck que sonaba'); return; }
        if (!d.isPlaying(I) && !tr.waitStart) { abort('Se paró el tema que entraba'); return; }
        // Control manual: si el crossfader no está donde lo dejó el piloto
        if (tr.lastX !== null && Math.abs(engine.state.crossfader - tr.lastX) > 0.03 && !tr.manual) {
            tr.manual = true;
            status('CONTROL MANUAL: terminá la mezcla con el crossfader');
        }

        // Arranque en frío: medir cuánto tardó en sonar y ajustar para la próxima
        if (tr.coldStartAt && !tr.coldMeasured && now - tr.coldStartAt > 160 && d.isPlaying(I) && !tr.seeks) {
            tr.coldMeasured = true;
            const expected = tr.entryPos - ((tr.t0 - now) / 1000) * rateOf(I);
            const err = d.pos(I) - expected; // negativo = sonó tarde
            tr.coldErr = err;
            if (Math.abs(err) < 0.06) { // un valor disparatado no se aprende
                startLatency = clamp(startLatency - err * 0.5, 0.01, 0.15);
                localStorage.setItem('dj_palooza_start_latency', startLatency.toFixed(4));
            }
        }
        if (tr.phase === 'preroll') {
            alignIncoming(now);
            if (tr.style === 'eco' || tr.style === 'corte') {
                if (now >= tr.t0 - tr.beatMs) {
                    endNudge(I);
                    tr.phase = 'cut';
                    if (tr.style === 'eco') d.echoOut(O, { beats: 1, fadeBeats: 1, feedback: 0.62 });
                }
            } else if (now >= tr.t0) { endNudge(I); tr.phase = 'mix'; }
            return;
        }

        if (tr.phase === 'cut') {
            const k = clamp((now - (tr.t0 - tr.beatMs)) / tr.beatMs, 0, 1);
            if (!tr.manual) setX(side(O) + (side(I) - side(O)) * (tr.style === 'corte' ? (now >= tr.t0 ? 1 : 0) : k));
            if (now >= tr.t0) finish();
            return;
        }

        if (tr.phase === 'mix') {
            const k = clamp((now - tr.t0) / tr.durMs, 0, 1);
            if (!tr.manual) {
                setX(side(O) + (side(I) - side(O)) * k);
                if (tr.style === 'filtro') {
                    eI.setFilter(-0.65 * clamp(1 - k * 2, 0, 1));
                    eO.setFilter(0.75 * clamp(k * 2 - 1, 0, 1));
                }
            }
            // Intercambio de graves en el compás del medio
            if (!tr.swapped && k >= 0.5) {
                tr.swapped = true;
                if (prefs.bassSwap) { eI.toggleKill('low', false); eO.toggleKill('low', true); }
            }
            const done = tr.manual
                ? (Math.abs(engine.state.crossfader - side(I)) < 0.02 || !d.isPlaying(O))
                : k >= 1;
            if (done) finish();
        }
    }

    function finish() {
        const d = D();
        const { O, I } = tr;
        endNudge(I);
        const eO = engine.deck(O), eI = engine.deck(I);
        if (!tr.manual) setX(side(I));
        if (app().setDeckPlaying) app().setDeckPlaying(O, false); else d.D[O].el.pause();
        if (d.loopActive(O)) d.loopExit(O);
        eO.toggleKill('low', false);
        eO.setFilter(0);
        eI.toggleKill('low', false);
        eI.setFilter(0);
        if (tr.synced) {
            d.setSync(I, false);
            if (prefs.tempoReturn) d.glideToNative(I, 16 * d.deckGrid(I).bar);
        }
        const title = tr.title;
        tr = null;
        ext = null;
        if (app().endTransition) app().endTransition(I);
        preparedFor = -2;
        status(`EN EL AIRE: ${title}`);
    }

    function abort(why) {
        const d = D();
        if (!tr) return;
        const { O, I } = tr;
        endNudge(I);
        const eI = engine.deck(I);
        d.setSync(I, false);
        tr.waitStart = false;
        if (d.isPlaying(I) && !tr.manual) { if (app().setDeckPlaying) app().setDeckPlaying(I, false); else d.D[I].el.pause(); }
        eI.toggleKill('low', false);
        eI.setFilter(0);
        engine.deck(O).toggleKill('low', false);
        engine.deck(O).setFilter(0);
        if (d.isPlaying(O)) setX(side(O));
        tr = null;
        if (app().abortTransition) app().abortTransition();
        preparedFor = -2;
        status(`Mezcla cancelada: ${why}`);
    }

    // -------------------------------------------------------------------------
    // Acciones
    // -------------------------------------------------------------------------
    // MEZCLAR YA: en el próximo bloque de 4 compases (mínimo 1,2 s para preparar)
    function mixNow() {
        if (!engine.ready) return;
        const d = D();
        if (tr) { status('Ya hay una mezcla en curso'); return; }
        const p = computePlan();
        if (!p || !p.tI) { status('No hay próximo tema cargado'); return; }
        if (!d.isPlaying(p.O)) { status('Primero dale PLAY'); return; }
        const bi = d.barInfo(p.O);
        const beatSec = 60 / d.effectiveBpm(p.O);
        // Mezcla: al próximo bloque de 4 compases. Eco/corte: al próximo compás.
        const unit = p.style === 'eco' || p.style === 'corte' ? 4 : 16;
        let beatsTo = unit - (((bi.beats % unit) + unit) % unit);
        while (beatsTo * beatSec < 1.3) beatsTo += unit;
        const t0 = performance.now() + beatsTo * beatSec * 1000;
        if (ext) releaseExtender(false);
        const synced = p.style === 'mezcla' || p.style === 'filtro';
        startTransition(p, t0, synced ? { bars: Math.min(p.bars || 8, 8) } : {});
    }

    function toggleExtender() {
        const d = D();
        const st = app().state ? app().state() : null;
        if (!d || !st) return;
        if (ext) { releaseExtender(true); return; }
        const O = st.activeDeck;
        if (!d.isPlaying(O)) { status('EXTENDER: no hay nada sonando'); return; }
        if (tr) { status('EXTENDER: esperá a que termine la mezcla'); return; }
        d.cancelGlide(O); // con el tempo moviéndose no se puede repetir sin cortes
        const L = d.phraseLoop(O, prefs.extendBars);
        if (!L) return;
        ext = { deck: O, auto: false, remaining: Infinity, lastT: performance.now() };
        status(`EXTENDER: repitiendo ${prefs.extendBars} compases sin cortes. Apretá de nuevo para seguir`);
    }

    function releaseExtender(atBoundary) {
        const d = D();
        if (!ext) return;
        if (d.loopActive(ext.deck)) d.loopExit(ext.deck, atBoundary);
        ext = null;
        status(atBoundary ? 'EXTENDER suelto: termina la frase y sigue el tema' : 'EXTENDER suelto');
    }

    function skipNext() {
        if (tr) { status('No se puede saltar durante la mezcla'); return; }
        if (app().skipNext && app().skipNext()) { preparedFor = -2; status('Tema salteado: queda para el final'); }
    }

    // -------------------------------------------------------------------------
    // Bucle
    // -------------------------------------------------------------------------
    function tick() {
        const now = performance.now();
        const dt = (now - lastTick) / 1000;
        lastTick = now;
        const d = D();
        if (!engine.ready || !d || !app().state) { render(); return; }
        if (tr) { stepTransition(now); render(); return; }
        const st = app().state();
        const O = st.activeDeck, I = other(O);

        // EXTENDER: se apagó desde afuera (EXIT del loop) o cuenta del tiempo extra
        if (ext) {
            if (!d.loopActive(ext.deck)) ext = null;
            else if (d.isPlaying(ext.deck)) {
                if (app().addShowTime) app().addShowTime(dt, ext.auto);
                if (ext.auto) {
                    ext.remaining -= dt;
                    if (ext.remaining <= 0) releaseExtender(true);
                }
            }
        }
        if (!d.isPlaying(O)) { plan = null; render(); return; }

        // Deck libre con el próximo tema (y si se terminó el setlist, uno compatible)
        if (!d.isPlaying(I) && preparedFor !== st.activeTrackIndex && app().prepareNext) {
            preparedFor = st.activeTrackIndex;
            const sl = app().getSetlist();
            if (st.activeTrackIndex + 1 >= sl.length && prefs.continueSet && app().appendCompatible) app().appendCompatible();
            app().prepareNext();
        }

        plan = computePlan();
        if (plan && plan.tI && prefs.enabled && !ext) {
            const rate = rateOf(O);
            const pos = d.pos(O);
            // Tema de improvisación (setlist): se extiende solo antes de la mezcla
            const t = plan.tO;
            if (t.improvBars && !t._improvDone && pos >= barTime(O, Math.max(1, plan.mixStartBar - prefs.extendBars)) && pos < plan.mixStartPos) {
                t._improvDone = true;
                d.cancelGlide(O);
                const L = d.phraseLoop(O, prefs.extendBars);
                if (L) {
                    ext = { deck: O, auto: true, remaining: t.improvBars * d.deckGrid(O).bar / rate, lastT: now };
                    status(`IMPROVISACIÓN: ${t.improvBars} compases extra para tu bajo (EXTENDER para cortar antes)`);
                }
            } else {
                const target = plan.style === 'eco' || plan.style === 'corte' ? plan.exitPos : plan.mixStartPos;
                const remain = (target - pos) / rate;
                const preroll = Math.max(2.5, 2 * d.deckGrid(O).bar / rate);
                if (remain <= preroll && remain > 0.6 && !d.loopActive(O)) startTransition(plan, now + remain * 1000);
                else if (remain <= 0.6 && !d.loopActive(O) && t._lateMix !== st.activeTrackIndex) {
                    // Se pasó el punto de mezcla (salto con un hot cue, por ejemplo): mezcla
                    // de inmediato si el tema se termina pronto, así no se corta la música
                    const end = (d.D[O].el.duration - pos) / rate;
                    if (end < 8 * d.deckGrid(O).bar / rate) { t._lateMix = st.activeTrackIndex; mixNow(); }
                }
            }
        }
        render();
    }

    // -------------------------------------------------------------------------
    // Interfaz
    // -------------------------------------------------------------------------
    let ui = null;
    function build() {
        const host = document.getElementById('pilot-panel');
        if (!host) return;
        host.innerHTML = `
            <button type="button" class="pl-btn pl-power" id="pl-power" data-midi-id="pilot.toggle" title="Piloto automático: mezcla solo el setlist"><i class="fa-solid fa-robot"></i> PILOTO</button>
            <button type="button" class="pl-btn pl-ext" id="pl-ext" data-midi-id="pilot.extend" title="Repetir la frase actual sin cortes (para improvisar). Apretá de nuevo para seguir"><i class="fa-solid fa-infinity"></i> EXTENDER</button>
            <button type="button" class="pl-btn pl-now" id="pl-now" data-midi-id="pilot.mixnow" title="Mezclar en el próximo bloque de 4 compases"><i class="fa-solid fa-forward"></i> MEZCLAR YA</button>
            <button type="button" class="pl-btn" id="pl-skip" data-midi-id="pilot.skip" title="Saltear el próximo tema (queda para el final)"><i class="fa-solid fa-forward-step"></i> SALTAR</button>
            <div class="pl-status"><div class="pl-line1" id="pl-line1">—</div><div class="pl-line2" id="pl-line2"></div>
                <div class="pl-progress"><div id="pl-fill"></div></div></div>
            <label class="pl-opt" title="Estilo de mezcla (Automático elige por tempo y tono)">ESTILO <select id="pl-style">
                <option value="auto">Automático</option><option value="mezcla">Mezcla larga</option><option value="filtro">Filtro</option>
                <option value="eco">Eco</option><option value="corte">Corte</option></select></label>
            <label class="pl-opt" title="Largo de la mezcla en compases">COMP. <select id="pl-bars">
                <option value="auto">Auto</option><option value="4">4</option><option value="8">8</option><option value="16">16</option><option value="32">32</option></select></label>
            <label class="pl-opt" title="Compases que repite EXTENDER">EXT. <select id="pl-extbars"><option value="4">4</option><option value="8">8</option><option value="16">16</option><option value="32">32</option></select></label>
            <label class="pl-opt pl-check" title="Al terminar el setlist sigue con temas compatibles de la biblioteca"><input type="checkbox" id="pl-continue"> SEGUIR</label>
            <label class="pl-opt pl-check" title="Intercambio de graves a mitad de la mezcla"><input type="checkbox" id="pl-swap"> GRAVES</label>
            <label class="pl-opt pl-check" title="Después de mezclar, volver de a poco al tempo original del tema"><input type="checkbox" id="pl-tempo"> TEMPO</label>`;
        const $ = id => host.querySelector('#' + id);
        ui = { host, power: $('pl-power'), ext: $('pl-ext'), now: $('pl-now'), skip: $('pl-skip'), l1: $('pl-line1'), l2: $('pl-line2'), fill: $('pl-fill') };
        ui.power.addEventListener('click', () => setEnabled(!prefs.enabled));
        ui.ext.addEventListener('click', toggleExtender);
        ui.now.addEventListener('click', mixNow);
        ui.skip.addEventListener('click', skipNext);
        const bindSel = (id, key, parse = v => v) => { const s = $(id); s.value = String(prefs[key]); s.addEventListener('change', () => { prefs[key] = parse(s.value); savePrefs(); }); };
        bindSel('pl-style', 'style');
        bindSel('pl-bars', 'bars', v => (v === 'auto' ? 'auto' : parseInt(v)));
        bindSel('pl-extbars', 'extendBars', v => parseInt(v));
        const bindChk = (id, key) => { const c = $(id); c.checked = !!prefs[key]; c.addEventListener('change', () => { prefs[key] = c.checked; savePrefs(); }); };
        bindChk('pl-continue', 'continueSet');
        bindChk('pl-swap', 'bassSwap');
        bindChk('pl-tempo', 'tempoReturn');
        if (window.djMidi) {
            window.djMidi.register('pilot.toggle', { label: 'Piloto automático on/off', type: 'button', press: () => setEnabled(!prefs.enabled) });
            window.djMidi.register('pilot.extend', { label: 'EXTENDER (repetir la frase)', type: 'button', press: toggleExtender });
            window.djMidi.register('pilot.mixnow', { label: 'MEZCLAR YA', type: 'button', press: mixNow });
            window.djMidi.register('pilot.skip', { label: 'SALTAR próximo tema', type: 'button', press: skipNext });
        }
        render();
    }

    function setEnabled(on) {
        prefs.enabled = !!on;
        savePrefs();
        if (!on && tr && tr.phase === 'preroll') abort('piloto apagado');
        status(on ? 'Piloto automático ENCENDIDO' : 'Piloto automático APAGADO (manual)');
        render();
    }

    let statusMsg = '', statusUntil = 0;
    function status(text) {
        statusMsg = text;
        statusUntil = performance.now() + 5000;
        if (app().status) app().status(text);
    }

    function render() {
        if (!ui) return;
        const d = D();
        ui.power.classList.toggle('active', prefs.enabled);
        ui.ext.classList.toggle('active', !!ext);
        ui.now.classList.toggle('active', !!tr);
        let l1 = '', l2 = '', fill = 0;
        if (tr) {
            const now = performance.now();
            if (tr.phase === 'preroll') {
                const s = Math.max(0, (tr.t0 - now) / 1000);
                l1 = `${STYLE_NAMES[tr.style]} → ${tr.title}`;
                l2 = `entra en ${Math.ceil(s / (tr.beatMs / 1000))} beats${tr.synced ? ' · sincronizado' : ''}`;
            } else if (tr.phase === 'cut') {
                l1 = `${STYLE_NAMES[tr.style]} → ${tr.title}`; l2 = '¡AHORA!'; fill = 1;
            } else {
                fill = clamp((now - tr.t0) / tr.durMs, 0, 1);
                const barNow = Math.min(tr.bars, Math.floor(fill * tr.bars) + 1);
                l1 = `MEZCLANDO ${barNow}/${tr.bars} → ${tr.title}`;
                l2 = tr.manual ? 'control manual' : (tr.swapped ? 'graves del tema nuevo' : `cambio de graves en el compás ${tr.bars / 2 + 1}`);
            }
        } else if (ext) {
            const L = d && d.loopActive(ext.deck);
            l1 = ext.auto ? 'IMPROVISACIÓN (EXTENDER automático)' : 'EXTENDIDO: la frase se repite sin cortes';
            l2 = ext.auto && isFinite(ext.remaining) ? `quedan ${Math.ceil(ext.remaining)} s · EXTENDER para seguir` : `${L ? L.bars : ''} compases · EXTENDER para seguir con el tema`;
        } else if (plan && plan.tI && d) {
            const gO = d.deckGrid(plan.O);
            const target = plan.style === 'eco' || plan.style === 'corte' ? plan.exitPos : plan.mixStartPos;
            const bars = (target - d.pos(plan.O)) / gO.bar;
            l1 = `${prefs.enabled ? 'Próxima' : 'Manual · próxima'}: ${STYLE_NAMES[plan.style]}${plan.bars ? ` ${plan.bars} comp.` : ''} → ${plan.tI.title}`;
            l2 = bars > 0 ? `en ${Math.ceil(bars)} compases (compás ${plan.style === 'eco' || plan.style === 'corte' ? plan.exitBar : plan.mixStartBar})` : 'pasada la salida: MEZCLAR YA';
        } else {
            l1 = prefs.enabled ? 'Piloto listo' : 'Piloto apagado';
            l2 = d && plan && !plan.tI ? 'sin próximo tema' : 'dale PLAY al primer tema';
        }
        if (performance.now() < statusUntil && !tr) l2 = statusMsg;
        if (ui.l1.textContent !== l1) ui.l1.textContent = l1;
        if (ui.l2.textContent !== l2) ui.l2.textContent = l2;
        ui.fill.style.width = `${Math.round(fill * 100)}%`;
    }

    window.djPilot = {
        prefs, mixNow, toggleExtender, skipNext, setEnabled,
        isEnabled: () => prefs.enabled,
        transition: () => tr, plan: () => plan, extending: () => !!ext,
        // Deck que conviene seguir en la tablatura: el que entra apenas toma los graves
        focus: () => (tr ? (tr.swapped || tr.phase === 'cut' ? tr.I : tr.O) : null)
    };
    document.addEventListener('DOMContentLoaded', () => { build(); setInterval(tick, 40); });
})();
