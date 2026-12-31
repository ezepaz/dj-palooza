/**
 * DJ PALOOZA — núcleo de la app
 * -----------------------------------------------------------------------------
 * Setlist (setlist.csv), carga de temas en los decks (con stems para MODO BAJO),
 * transporte, HUD, notas del show y línea de tiempo del show con el solver de
 * "explosión" (adelantar/retrasar el clímax). La mezcla la hace autopilot.js,
 * la tablatura bass-ui.js, el controlador controller.js y las visuales vj.js.
 * Todo funciona sin internet.
 */
(function () {
    'use strict';

    const engine = window.djEngine;
    const D = () => window.djDecks;
    const $ = id => document.getElementById(id);
    const other = id => (id === 'A' ? 'B' : 'A');
    const side = id => (id === 'A' ? 0 : 1);
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const escapeHtml = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    const SETLIST_URL = 'setlist.csv';
    const CLIMAX = /animals/i;                 // tema de la "explosión" del show
    const IMPROV = /parties/i;                 // tema base para improvisar (×4)
    const IMPROV_FACTOR = 4;
    const IMPROV_PREFIX = /^IMPROVISACI[ÓO]N DE BAJO EN CURSO - SECCI[ÓO]N EXTENDIDA\.\s*/i;
    const IMPROV_SUFFIX = /\s*\(Duraci[óo]n de compases multiplicada x4 para tu solo e improvisaci[óo]n\)\.?\s*$/i;
    const LS = {
        active: 'dj_palooza_active_track', extra: 'dj_palooza_show_extra', extraClimax: 'dj_palooza_show_extra_climax',
        improv: 'dj_palooza_show_improv', stems: 'dj_palooza_use_stems'
    };

    // -------------------------------------------------------------------------
    // Estado
    // -------------------------------------------------------------------------
    let setlist = [];
    let activeTrackIndex = 0;
    let activeDeck = 'A';
    let cursor = -1;                 // tema seleccionado (lista, browse del controlador)
    let transitionTo = null;         // deck que entra mientras mezcla el piloto
    const players = { A: null, B: null };
    const deckLoaded = { A: null, B: null };
    const deckSrc = { A: null, B: null };
    let decksReady = false;
    let libraryReady = false;
    // Temas cargados antes de que llegara la biblioteca (arranque lento): sin ella no se sabe si tienen
    // el bajo separado (stems) ni dónde cae su grilla. Cuando llega se cargan bien (reloadBlind).
    const blindLoad = { A: null, B: null };
    let playWhenLoaded = false;      // PLAY apretado mientras la carga inicial espera la biblioteca
    // Tiempo extra del show: EXTENDER manual (suma al total) e improvisación planificada
    let showExtra = parseFloat(localStorage.getItem(LS.extra)) || 0;
    let showExtraBeforeClimax = parseFloat(localStorage.getItem(LS.extraClimax)) || 0;
    let improvDone = parseFloat(localStorage.getItem(LS.improv)) || 0;
    const useStems = () => localStorage.getItem(LS.stems) !== '0';

    // -------------------------------------------------------------------------
    // Motor de audio: se crea con el primer gesto del usuario
    // -------------------------------------------------------------------------
    function ensureAudioEngine() {
        if (!engine) return null;
        if (!engine.ready) {
            try {
                engine.init({ A: players.A, B: players.B });
                updateDeckVolumes();
            } catch (err) {
                console.error('No se pudo iniciar el motor de audio:', err);
                return null;
            }
        }
        engine.resume();
        return engine;
    }

    // -------------------------------------------------------------------------
    // Biblioteca y grid de cada tema
    // -------------------------------------------------------------------------
    const libIdOf = t => (t ? (D() ? D().libIdFor(t) : (t.libraryId || null)) : null);
    const libOf = t => { const id = libIdOf(t); return id && window.djLibrary ? window.djLibrary.get(id) : null; };
    function gridOf(t) {
        if (D()) return D().gridFor(t, null);
        const bpm = parseFloat(t && t.bpm) || 120;
        return { bpm, offset: 0, beat: 60 / bpm, bar: 240 / bpm };
    }
    // Último compás que entra completo en el archivo (si se conoce la duración)
    function lastBarOf(t) {
        const lib = libOf(t);
        if (!lib || !lib.duration) return null;
        const g = gridOf(t);
        return Math.max(2, Math.floor((lib.duration - g.offset) / g.bar));
    }
    // Compás de salida efectivo: el del setlist, o el analizado si el del setlist queda después del final
    function exitBarOf(t) {
        const want = parseInt(t.exitBar) || 0;
        const last = lastBarOf(t);
        if (!last) return want || 64;
        if (want && want <= last) return want;
        const lib = libOf(t);
        const analyzed = lib && parseInt(lib.exitBar);
        if (analyzed && analyzed <= last && analyzed > (parseInt(t.entryBar) || 1)) return analyzed;
        return last;
    }
    const entryBarOf = t => Math.max(1, parseInt(t.entryBar) || 1);
    function entryPos(t, deckId) { return D() ? D().barTimeFor(t, entryBarOf(t), deckId) : 0; }
    // Segundos que el tema ocupa en el show (entre entrada y salida, más la improvisación)
    function planSeconds(t) {
        const g = gridOf(t);
        return Math.max(0, exitBarOf(t) - entryBarOf(t) + (t.improvBars || 0)) * g.bar;
    }

    // -------------------------------------------------------------------------
    // Setlist: lectura del CSV
    // -------------------------------------------------------------------------
    function parseCsv(text) {
        const rows = [];
        let row = [], cell = '', q = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (q) {
                if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
                else cell += ch;
            } else if (ch === '"') q = true;
            else if (ch === ',') { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') {
                if (ch === '\r' && text[i + 1] === '\n') i++;
                row.push(cell); rows.push(row); row = []; cell = '';
            } else cell += ch;
        }
        if (cell || row.length) { row.push(cell); rows.push(row); }
        return rows.filter(r => r.some(c => c.trim()));
    }

    // Columnas: Track, Artista, Capa, Energía, BPM, Clave, Entrada, Salida, Notas, ID Biblioteca
    function rowToItem(cells, i) {
        const c = cells.map(x => (x || '').trim());
        const title = c[0];
        let layer = c[2] || 'Textura';
        const entryBar = parseInt(c[6]) || 1;
        let exitBar = parseInt(c[7]) || 64;
        let intro = c[8] || '';
        let improvBars = 0;
        // Tema base de improvisación: duración ×4 tocando encima. El tiempo extra lo
        // pone el piloto repitiendo la frase sin cortes (antes se estiraba la salida
        // y cada GUARDAR la volvía a multiplicar).
        if (IMPROV.test(title)) {
            layer = 'Cimiento';
            if (IMPROV_PREFIX.test(intro) || IMPROV_SUFFIX.test(intro)) {
                exitBar = entryBar + Math.round((exitBar - entryBar) / IMPROV_FACTOR);
                intro = intro.replace(IMPROV_PREFIX, '').replace(IMPROV_SUFFIX, '');
            }
            improvBars = (exitBar - entryBar) * (IMPROV_FACTOR - 1);
        }
        return {
            id: `sl-${i}`,
            title,
            artist: c[1] || 'Artista desconocido',
            layer,
            energy: parseInt(c[3]) || 3,
            bpm: parseFloat(c[4]) || 124,
            key: c[5] || '',
            entryBar, exitBar, improvBars,
            intro,
            libraryId: c[9] || null,
            youtubeId: c[9] || null,
            originalIndex: i
        };
    }

    async function importSetlist(isManual) {
        const btn = $('btn-import');
        if (btn) { btn.disabled = true; btn.classList.add('busy'); }
        try {
            const res = await fetch(`${SETLIST_URL}?t=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const rows = parseCsv(await res.text());
            const items = rows.slice(1).map(rowToItem).filter(t => t.title);
            if (!items.length) throw new Error('el CSV no tiene temas');
            const playing = anyPlaying();
            if (playing && setlist.length) {
                // En vivo: se mantiene lo que suena y se reemplaza lo que viene
                const cur = setlist[activeTrackIndex];
                const curLib = libIdOf(cur);
                const idx = items.findIndex(t => libIdOf(t) === curLib || t.title === cur.title);
                setlist = items;
                activeTrackIndex = idx >= 0 ? idx : 0;
                if (idx >= 0) relinkDeckItems();
            } else {
                setlist = items;
                let saved = parseInt(localStorage.getItem(LS.active));
                if (!(saved >= 0 && saved < items.length)) saved = 0;
                activeTrackIndex = saved;
            }
            cursor = -1;
            renderSetlist();
            if (!playing) { decksReady = false; loadInitialDecks(); }
            status(`SETLIST: ${items.length} TEMAS`);
            if (isManual) flashMsg(`Setlist recargado (${items.length} temas)`);
        } catch (err) {
            console.error(err);
            status('NO SE PUDO LEER setlist.csv');
            if (isManual) alert(`No se pudo leer setlist.csv: ${err.message}\n¿Está corriendo server.py?`);
        } finally {
            if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
        }
    }

    // Después de recargar el CSV: los decks apuntan a los ítems nuevos equivalentes
    function relinkDeckItems() {
        ['A', 'B'].forEach(id => {
            const t = deckLoaded[id];
            if (!t) return;
            const lid = libIdOf(t);
            const match = setlist.find(s => libIdOf(s) === lid);
            if (match) deckLoaded[id] = match;
        });
    }

    async function saveSetlist() {
        const rows = setlist.map(t => ({
            title: t.title, artist: t.artist, layer: t.layer, energy: t.energy, bpm: t.bpm, key: t.key,
            entryBar: t.entryBar, exitBar: t.exitBar, intro: t.intro, libraryId: libIdOf(t) || t.libraryId || ''
        }));
        try {
            const res = await fetch('/save_setlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rows) });
            const data = await res.json();
            if (data.status !== 'success') throw new Error(data.error || 'error');
            status(`GUARDADO (${setlist.length} TEMAS)`);
            flashMsg('setlist.csv guardado');
            return true;
        } catch (e) {
            alert(`No se pudo guardar setlist.csv: ${e.message}`);
            return false;
        }
    }

    // -------------------------------------------------------------------------
    // Decks
    // -------------------------------------------------------------------------
    const isDeckPlaying = id => !!(players[id] && players[id].src && !players[id].paused);
    const anyPlaying = () => isDeckPlaying('A') || isDeckPlaying('B');

    async function resolveSource(t) {
        const libId = libIdOf(t);
        if (libId) {
            const lib = libOf(t);
            if (lib && lib.stems && useStems()) return { url: `stems/${encodeURIComponent(libId)}.ogg`, stems: true, gain: parseFloat(lib.stemsGain) || 1 };
            return { url: `media/${encodeURIComponent(libId)}`, stems: false, gain: 1 };
        }
        // Sin biblioteca: archivo suelto en audio/<id>.<ext>
        if (t.youtubeId) {
            for (const ext of ['m4a', 'webm', 'mp3', 'ogg', 'wav', 'flac']) {
                const url = `audio/${encodeURIComponent(t.youtubeId)}.${ext}`;
                try { if ((await fetch(url, { method: 'HEAD' })).ok) return { url, stems: false, gain: 1 }; } catch (e) { /* sigue */ }
            }
        }
        return null;
    }

    function waitMeta(el, ms = 8000) {
        return new Promise(resolve => {
            if (el.readyState >= 1) { resolve(true); return; }
            const done = ok => { el.removeEventListener('loadedmetadata', onOk); el.removeEventListener('error', onErr); clearTimeout(t); resolve(ok); };
            const onOk = () => done(true), onErr = () => done(false);
            const t = setTimeout(() => done(false), ms);
            el.addEventListener('loadedmetadata', onOk);
            el.addEventListener('error', onErr);
        });
    }

    function applySource(id, src) {
        const el = players[id];
        const ed = engine && engine.ready ? engine.deck(id) : null;
        el.dataset.stems = src.stems ? '1' : '0';
        el.dataset.stemsGain = String(src.gain || 1);
        if (ed) ed.setStems(src.stems, src.gain);
        deckSrc[id] = src.url;
        el.src = src.url;
        el.load();
        // load() vuelve la velocidad del reproductor a 1: el tema nuevo va al tempo del deck (el que
        // muestra la pantalla), como el pitch de un CDJ, que queda donde lo dejaste
        if (ed) ed.playAt(ed.getRate());
    }

    // Pone el audio en el deck y espera a que se pueda usar. startAt: dónde arranca si le dan PLAY
    // mientras carga. Si el de stems no abre (archivo borrado de la caché), va el original.
    async function openSource(id, t, src, startAt = null) {
        const el = players[id];
        applySource(id, src);
        if (startAt !== null) el.currentTime = startAt;
        let ok = await waitMeta(el);
        if (!ok && src.stems && deckLoaded[id] === t) {
            applySource(id, { url: `media/${encodeURIComponent(libIdOf(t))}`, stems: false, gain: 1 });
            if (startAt !== null) el.currentTime = startAt;
            ok = await waitMeta(el);
        }
        return ok;
    }

    // Carga un tema en un deck y lo deja en su compás de entrada (o en seekPos)
    async function loadOnDeck(id, t, { seekPos = null, play = false } = {}) {
        const el = players[id];
        if (!el || !t) return false;
        if (isDeckPlaying(id) && deckLoaded[id] !== t) { status(`EL DECK ${id} ESTÁ SONANDO`); return false; }
        deckLoaded[id] = t;
        const blind = !libraryReady; // sin la biblioteca no se sabe si tiene stems ni dónde cae la grilla
        const src = await resolveSource(t);
        if (deckLoaded[id] !== t) return false; // se cargó otro mientras tanto
        if (!src) {
            el.pause();
            if (deckSrc[id]) { el.removeAttribute('src'); el.load(); deckSrc[id] = null; }
            blindLoad[id] = blind ? { t, pos: null, cue: null } : null;
            if (blind && libraryReady) reloadBlind(id); // la biblioteca llegó mientras tanto
            status(`"${t.title}": SIN ARCHIVO DE AUDIO`);
            updateHud(true);
            return false;
        }
        if (deckSrc[id] !== src.url) {
            const ok = await openSource(id, t, src);
            if (deckLoaded[id] !== t) return false;
            if (!ok) { status(`NO SE PUDO ABRIR "${t.title}"`); return false; }
        } else if (D() && D().D[id].track !== t) D().refresh(id); // mismo audio, otro ítem del setlist
        if (!isDeckPlaying(id)) {
            const target = seekPos !== null ? seekPos : entryPos(t, id);
            if (D()) D().seek(id, target); else el.currentTime = target;
        }
        // Sin la biblioteca: se anota dónde quedó y su CUE, para saber después si alguien los movió
        blindLoad[id] = blind ? { t, pos: D() ? D().pos(id) : el.currentTime, cue: D() ? D().D[id].cuePoint : null } : null;
        if (play) { ensureAudioEngine(); el.play().catch(err => console.warn('No se pudo reproducir:', err)); }
        if (blind && libraryReady) reloadBlind(id); // la biblioteca llegó mientras cargaba
        updateHud(true);
        renderSetlistSoon();
        return true;
    }

    // Arranque lento: el tema se cargó antes de que llegara la biblioteca, con el audio original (sin el
    // bajo separado para MODO BAJO) y una grilla supuesta (la entrada y el CUE un poco corridos). Ahora se
    // carga bien: si nadie lo movió, queda en su compás de entrada; si lo moviste, donde lo dejaste, y tu
    // CUE también. Si está sonando no se corta: se arregla cuando lo pares.
    async function reloadBlind(id) {
        const b = blindLoad[id], t = deckLoaded[id], el = players[id];
        if (!b || !libraryReady) return;
        if (b.t !== t) { blindLoad[id] = null; return; }
        const busy = () => isDeckPlaying(id) || !!(D() && D().D[id].cueHold);
        if (busy()) return;
        if (!deckSrc[id]) { blindLoad[id] = null; loadOnDeck(id, t); return; } // no había audio: se prueba de nuevo
        const src = await resolveSource(t);
        if (blindLoad[id] !== b || deckLoaded[id] !== t || busy()) return;
        blindLoad[id] = null;
        if (!src) return;
        const dd = D() ? D().D[id] : null;
        const now = dd ? D().pos(id) : el.currentTime;
        const target = b.pos !== null && Math.abs(now - b.pos) > 0.02 ? now : entryPos(t, id);
        const cue = dd && b.cue !== null && Math.abs(dd.cuePoint - b.cue) > 0.001 ? dd.cuePoint : entryPos(t, id);
        if (src.url !== deckSrc[id]) {
            const ok = await openSource(id, t, src, target);
            if (deckLoaded[id] !== t) return;
            if (!ok) { status(`NO SE PUDO ABRIR "${t.title}"`); return; }
        }
        if (dd) dd.cuePoint = cue;
        if (!isDeckPlaying(id)) { if (D()) D().seek(id, target); else el.currentTime = target; }
        updateHud(true);
        renderSetlistSoon();
    }

    function loadInitialDecks() {
        if (!setlist.length || anyPlaying()) return;
        if (!libraryReady && !loadInitialDecks.waited) {
            // Con la biblioteca se sabe si hay stems: se espera un poco (si llega después, se corrige)
            loadInitialDecks.waited = true;
            setTimeout(() => { if (!decksReady) loadInitialDecks(); }, 2500);
            return;
        }
        decksReady = true;
        const play = playWhenLoaded, t = setlist[activeTrackIndex];
        playWhenLoaded = false;
        loadOnDeck(activeDeck, t, { play }).then(ok => { if (ok && play) status(`AL AIRE: ${t.title}`); });
        prepareNext();
        updateNotes();
    }

    // Deja el próximo tema del setlist en el deck libre (si no está sonando)
    function prepareNext() {
        const idle = other(activeDeck);
        if (isDeckPlaying(idle)) return false;
        const next = setlist[activeTrackIndex + 1];
        updateNotes();
        if (!next) return false;
        loadOnDeck(idle, next);
        return true;
    }

    // Tema actual (con todo parado): lo pone en el deck activo
    function makeCurrent(index) {
        if (index < 0 || index >= setlist.length || anyPlaying()) return;
        activeTrackIndex = index;
        onActiveChanged();
        if (index === 0) resetShowClock();
        loadOnDeck(activeDeck, setlist[index]);
        prepareNext();
        renderSetlist();
        updateNotes();
    }

    // Lo deja como próximo: lo mueve justo después del tema actual
    function makeNext(index) {
        if (index < 0 || index >= setlist.length || index === activeTrackIndex) return false;
        if (transitionTo) { status('ESPERÁ A QUE TERMINE LA MEZCLA'); return false; }
        const [t] = setlist.splice(index, 1);
        if (index < activeTrackIndex) activeTrackIndex--;
        setlist.splice(activeTrackIndex + 1, 0, t);
        cursor = activeTrackIndex + 1;
        renderSetlist();
        prepareNext();
        flashMsg(`Próximo: ${t.title}`);
        return true;
    }

    // Cambió el tema al aire: banderas del piloto y tiempo de improvisación de cero
    function onActiveChanged() {
        const t = setlist[activeTrackIndex];
        if (t) { delete t._improvDone; delete t._lateMix; }
        improvDone = 0;
        localStorage.setItem(LS.active, activeTrackIndex);
        localStorage.setItem(LS.improv, 0);
    }

    function resetShowClock() {
        showExtra = 0; showExtraBeforeClimax = 0; improvDone = 0;
        localStorage.setItem(LS.extra, 0);
        localStorage.setItem(LS.extraClimax, 0);
        localStorage.setItem(LS.improv, 0);
    }

    // -------------------------------------------------------------------------
    // Transporte
    // -------------------------------------------------------------------------
    function setCrossfader(x) {
        if (!ensureAudioEngine()) return;
        engine.setCrossfader(clamp(x, 0, 1));
        updateDeckVolumes();
    }

    function setDeckPlaying(id, play) {
        ensureAudioEngine();
        const el = players[id];
        if (!el || !el.src) return;
        if (play) el.play().catch(err => console.warn('No se pudo reproducir:', err));
        else el.pause();
        updateHud(true);
    }

    function togglePlayPause() {
        ensureAudioEngine();
        if (anyPlaying()) {
            // Pausa general (también corta una mezcla en curso)
            setDeckPlaying('A', false);
            setDeckPlaying('B', false);
            status('SET EN PAUSA');
            return;
        }
        if (!deckLoaded[activeDeck] || !deckSrc[activeDeck]) {
            if (!setlist.length) { status('NO HAY SETLIST'); return; }
            if (!decksReady && !libraryReady && loadInitialDecks.waited) {
                // La carga inicial espera la biblioteca (para tener el bajo separado): arranca apenas cargue
                playWhenLoaded = true;
                status('CARGANDO: ARRANCA APENAS ESTÉ LISTO');
                return;
            }
            loadOnDeck(activeDeck, setlist[activeTrackIndex], { play: true }).then(() => { prepareNext(); });
            return;
        }
        // Que el deck al aire se escuche
        const g = engine && engine.ready ? engine.crossfaderGains()[side(activeDeck)] : 1;
        if (g < 0.05) setCrossfader(side(activeDeck));
        if (activeTrackIndex === 0 && D() && D().pos(activeDeck) <= entryPos(setlist[0], activeDeck) + 0.5) resetShowClock();
        setDeckPlaying(activeDeck, true);
        status(`AL AIRE: ${deckLoaded[activeDeck].title}`);
    }

    // CUE general: vuelve al compás de entrada del tema al aire (y pausa)
    function cueActive() {
        const t = deckLoaded[activeDeck];
        if (!t) return;
        if (isDeckPlaying(activeDeck)) setDeckPlaying(activeDeck, false);
        if (D()) D().seek(activeDeck, entryPos(t, activeDeck));
        status('CUE: COMPÁS DE ENTRADA');
    }

    // El deck libre quedó sonando solo (mezcla manual): pasa a ser el que está al aire
    function promoteDeck(id) {
        if (id === activeDeck || transitionTo) return;
        const t = deckLoaded[id];
        let idx = setlist.indexOf(t);
        if (idx < 0 && t) { setlist.splice(activeTrackIndex + 1, 0, t); idx = activeTrackIndex + 1; }
        activeDeck = id;
        if (idx >= 0) activeTrackIndex = idx;
        onActiveChanged();
        renderSetlist();
        updateNotes();
        status(`DECK ${id} AL AIRE`);
    }

    function onEnded(id) {
        if (id !== activeDeck) return;
        const o = other(id);
        if (isDeckPlaying(o)) return; // deck-ui lo promueve
        const next = setlist[activeTrackIndex + 1];
        const pilotOn = window.djPilot && window.djPilot.isEnabled();
        if (pilotOn && next && deckLoaded[o] === next && deckSrc[o]) {
            // El tema terminó antes de la mezcla: corte para que no haya silencio
            setCrossfader(side(o));
            setDeckPlaying(o, true);
            status('CORTE: EL TEMA TERMINÓ ANTES DE LA MEZCLA');
        } else status('FIN DEL TEMA');
    }

    // Avisos del piloto automático
    function beginTransition(I) { transitionTo = I; updateNotes(); updateHud(true); }
    function endTransition(I) {
        transitionTo = null;
        const t = deckLoaded[I];
        let idx = setlist.indexOf(t);
        if (idx < 0 && t) { setlist.splice(activeTrackIndex + 1, 0, t); idx = activeTrackIndex + 1; }
        activeDeck = I;
        if (idx >= 0) activeTrackIndex = idx;
        onActiveChanged();
        if (cursor >= 0 && cursor <= activeTrackIndex) cursor = -1;
        renderSetlist();
        updateNotes();
        updateHud(true);
    }
    function abortTransition() { transitionTo = null; updateNotes(); updateHud(true); }

    // SALTAR: el próximo tema pasa al final del setlist
    function skipNext() {
        const i = activeTrackIndex + 1;
        if (i >= setlist.length - 1) { status('NO HAY OTRO TEMA PARA SALTAR'); return false; }
        const [t] = setlist.splice(i, 1);
        setlist.push(t);
        renderSetlist();
        prepareNext();
        return true;
    }

    // SEGUIR: al terminar el setlist agrega el tema más compatible de la biblioteca
    function appendCompatible() {
        const lib = window.djLibrary;
        const cur = setlist[activeTrackIndex];
        const curLib = libOf(cur);
        if (!lib || !curLib) return false;
        const used = new Set(setlist.map(libIdOf));
        const bpm0 = parseFloat(curLib.bpm) || parseFloat(cur.bpm) || 124;
        const e0 = parseInt(curLib.energy) || 3;
        let best = null, bestScore = Infinity;
        lib.all().forEach(t => {
            if (used.has(t.id) || t.missing || !t.analyzed || !t.bpm) return;
            let r = t.bpm / bpm0;
            if (r > 1.45) r /= 2; else if (r < 0.7) r *= 2;
            const tempo = Math.abs(r - 1) * 100;
            const hd = lib.harmonicDistance(curLib, t);
            let score = tempo * 2 + (hd === null ? 3 : hd * 2.5) + Math.abs((parseInt(t.energy) || 3) - e0);
            if (tempo > 6) score += 20;
            if (t.bass) score -= 1;
            if (score < bestScore) { best = t; bestScore = score; }
        });
        if (!best) return false;
        setlist.push(libraryToSetlistItem(best));
        renderSetlist();
        flashMsg(`SEGUIR: se agregó "${best.title}"`);
        return true;
    }

    // -------------------------------------------------------------------------
    // Setlist en pantalla
    // -------------------------------------------------------------------------
    function renderSetlist() {
        const list = $('setlist-tracks');
        if (!list) return;
        const filter = ($('search-tracks-input') ? $('search-tracks-input').value : '').toLowerCase().trim();
        const frag = document.createDocumentFragment();
        let visible = 0;
        setlist.forEach((t, i) => {
            const hay = `${t.title} ${t.artist} ${t.layer}`.toLowerCase();
            if (filter && !hay.includes(filter)) return;
            visible++;
            const lib = libOf(t);
            const onDeck = ['A', 'B'].filter(id => deckLoaded[id] === t);
            const exitEff = exitBarOf(t);
            const exitWarn = lib && lib.duration && (parseInt(t.exitBar) || 0) > exitEff;
            const key = lib && lib.camelot ? `${lib.key || ''} · ${lib.camelot}` : t.key;
            const bpm = lib && lib.bpm ? (+lib.bpm).toFixed(1) : t.bpm;
            const item = document.createElement('div');
            item.className = 'track-item' + (i === activeTrackIndex ? ' active' : '') + (i < activeTrackIndex ? ' played' : '') +
                (i === cursor ? ' selected' : '') + (i === activeTrackIndex + 1 ? ' next' : '') + (CLIMAX.test(t.title) ? ' climax' : '');
            item.dataset.index = i;
            item.innerHTML = `
                <div class="track-num">${String(i + 1).padStart(2, '0')}</div>
                <div class="track-info">
                    <div class="track-title">${escapeHtml(t.title)}</div>
                    <div class="track-artist">${escapeHtml(t.artist)}</div>
                    <div class="track-detail-row">
                        <span class="track-layer-badge layer-${escapeHtml((t.layer || 'textura').toLowerCase())}">${escapeHtml(t.layer || 'Textura')}</span>
                        <span class="energy-indicator" title="Energía">${'⚡'.repeat(clamp(t.energy || 3, 1, 5))}</span>
                        <span class="key-badge" title="Tonalidad">${escapeHtml(key || '?')}</span>
                        <span class="bars-badge${exitWarn ? ' warn' : ''}" title="${exitWarn ? `La salida del setlist (compás ${t.exitBar}) queda después del final del archivo: se usa el compás ${exitEff}` : 'Compás de entrada y de salida'}">${entryBarOf(t)}–${exitEff}${exitWarn ? ' ⚠' : ''}</span>
                        ${t.improvBars ? `<span class="improv-badge" title="Tema para improvisar: el piloto repite la frase ${t.improvBars} compases más">IMPRO ×${IMPROV_FACTOR}</span>` : ''}
                        ${lib && lib.bass ? '<span class="tab-badge" title="Tablatura de bajo lista"><i class="fa-solid fa-guitar"></i></span>' : ''}
                        ${onDeck.map(id => `<span class="deck-badge deck-${id.toLowerCase()}">${id}</span>`).join('')}
                    </div>
                </div>
                <div class="track-meta">
                    <div class="track-duration">${fmtClock(planSeconds(t))}</div>
                    <div class="track-bpm">${bpm}<span class="u"> BPM</span></div>
                </div>
                <button type="button" class="btn-delete-track" title="Quitar del setlist (se guarda en setlist.csv)"><i class="fa-solid fa-trash-can"></i></button>`;
            item.addEventListener('click', e => {
                if (e.target.closest('.btn-delete-track')) { e.stopPropagation(); deleteTrack(i); return; }
                selectTrack(i);
            });
            item.addEventListener('dblclick', () => { if (!anyPlaying()) makeCurrent(i); else makeNext(i); });
            frag.appendChild(item);
        });
        list.innerHTML = '';
        list.appendChild(frag);
        const cnt = $('track-count');
        if (cnt) cnt.textContent = filter ? `${visible}/${setlist.length} temas` : `${setlist.length} temas`;
        const dur = $('set-duration');
        if (dur) dur.textContent = fmtHMS(setlist.reduce((s, t) => s + planSeconds(t), 0));
        updateMarksEditor();
        if (window.djLibrary) window.djLibrary.refresh();
    }

    // Click: seleccionar. Con todo parado, también lo deja listo para arrancar.
    // Doble click sonando: queda como próximo tema.
    function selectTrack(i) {
        cursor = i;
        if (!anyPlaying() && i !== activeTrackIndex) makeCurrent(i);
        else renderSetlist();
        scrollToCursor();
    }

    function scrollToCursor() {
        const el = document.querySelector(`.track-item[data-index="${cursor >= 0 ? cursor : activeTrackIndex}"]`);
        if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    function deleteTrack(i) {
        const t = setlist[i];
        if (!t) return;
        if (['A', 'B'].some(id => deckLoaded[id] === t && isDeckPlaying(id))) { alert('Ese tema está sonando.'); return; }
        if (!confirm(`¿Quitar "${t.title}" del setlist?\nSe guarda en setlist.csv.`)) return;
        setlist.splice(i, 1);
        if (i < activeTrackIndex) activeTrackIndex--;
        activeTrackIndex = clamp(activeTrackIndex, 0, Math.max(0, setlist.length - 1));
        if (cursor === i) cursor = -1;
        renderSetlist();
        if (!anyPlaying() && setlist.length) { decksReady = false; loadInitialDecks(); } else prepareNext();
        saveSetlist();
    }

    // Controlador: recorrer el setlist y cargar
    function browse(n) {
        if (!setlist.length) return;
        const base = cursor >= 0 ? cursor : activeTrackIndex;
        cursor = clamp(base + n, 0, setlist.length - 1);
        renderSetlist();
        scrollToCursor();
    }
    function loadSelected(deckId) {
        const i = cursor >= 0 ? cursor : activeTrackIndex + 1;
        if (!setlist[i]) return;
        if (!deckId) { if (anyPlaying()) makeNext(i); else makeCurrent(i); return; }
        if (isDeckPlaying(deckId)) { status(`EL DECK ${deckId} ESTÁ SONANDO`); return; }
        if (deckId === activeDeck && !anyPlaying()) { makeCurrent(i); return; }
        if (deckId === other(activeDeck)) { if (i !== activeTrackIndex + 1) makeNext(i); else prepareNext(); return; }
        // Deck al aire parado mientras suena el otro: se carga directo
        loadOnDeck(deckId, setlist[i]);
    }

    // -------------------------------------------------------------------------
    // Marcas de entrada/salida
    // -------------------------------------------------------------------------
    const markTarget = () => setlist[cursor >= 0 ? cursor : activeTrackIndex];
    function updateMarksEditor() {
        const t = markTarget();
        setText('marks-track', t ? t.title : '—');
        const ein = $('edit-entry'), eout = $('edit-exit');
        if (ein && document.activeElement !== ein) ein.value = t ? entryBarOf(t) : '';
        if (eout && document.activeElement !== eout) eout.value = t ? (parseInt(t.exitBar) || '') : '';
    }
    function applyMarks() {
        const t = markTarget();
        if (!t) return;
        const a = parseInt($('edit-entry').value), b = parseInt($('edit-exit').value);
        if (a > 0) t.entryBar = a;
        if (b > 0) t.exitBar = b;
        if (t.improvBars) t.improvBars = (t.exitBar - t.entryBar) * (IMPROV_FACTOR - 1);
        renderSetlist();
        flashMsg('Marcas aplicadas (GUARDAR para escribir el CSV)');
    }
    // Marca en el compás que está sonando en el deck donde está ese tema
    function markHere(which) {
        const t = markTarget();
        const id = ['A', 'B'].find(x => deckLoaded[x] === t);
        if (!t || !id || !D()) { flashMsg('Ese tema no está en ningún deck'); return; }
        const bar = Math.max(1, Math.round(D().barInfo(id).beats / 4) + 1);
        $(which === 'in' ? 'edit-entry' : 'edit-exit').value = bar;
        applyMarks();
    }

    // -------------------------------------------------------------------------
    // Análisis
    // -------------------------------------------------------------------------
    async function analyzeSelected() {
        const t = markTarget();
        const btn = $('btn-analyze-track');
        if (!t) return;
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> ANALIZANDO';
        try {
            const res = await fetch('/analyze_track', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ youtubeId: t.youtubeId, libraryId: libIdOf(t) || t.libraryId })
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);
            t.bpm = data.bpmExact ? Math.round(data.bpmExact * 100) / 100 : data.bpm;
            t.key = data.key || t.key;
            if (data.libraryId) t.libraryId = data.libraryId;
            if (window.djLibrary) await window.djLibrary.reload();
            if (D() && data.libraryId) D().invalidate(data.libraryId);
            renderSetlist();
            flashMsg(`Analizado: ${t.bpm} BPM · ${t.key}. La tablatura se rehace en segundo plano.`);
        } catch (e) {
            alert(`No se pudo analizar: ${e.message}`);
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-wave-square"></i> ANALIZAR';
        }
    }

    // -------------------------------------------------------------------------
    // Línea de tiempo del show y explosión (clímax)
    // -------------------------------------------------------------------------
    let lastExtraSave = 0;
    function addShowTime(dt, auto) {
        if (!(dt > 0) || dt > 1) return;
        if (auto) improvDone += dt;
        else {
            showExtra += dt;
            const ci = setlist.findIndex(t => CLIMAX.test(t.title));
            if (ci > activeTrackIndex) showExtraBeforeClimax += dt;
        }
        const now = performance.now();
        if (now - lastExtraSave > 2000) {
            lastExtraSave = now;
            localStorage.setItem(LS.extra, showExtra.toFixed(1));
            localStorage.setItem(LS.extraClimax, showExtraBeforeClimax.toFixed(1));
            localStorage.setItem(LS.improv, improvDone.toFixed(1));
        }
    }

    function updateShowFlow() {
        const timeEl = $('show-flow-time');
        if (!timeEl || !setlist.length) return;
        let elapsed = 0;
        for (let i = 0; i < activeTrackIndex && i < setlist.length; i++) elapsed += planSeconds(setlist[i]);
        const cur = setlist[activeTrackIndex];
        if (cur && deckLoaded[activeDeck] === cur && D() && D().hasTrack(activeDeck)) {
            const g = gridOf(cur);
            const span = (exitBarOf(cur) - entryBarOf(cur)) * g.bar;
            elapsed += clamp(D().pos(activeDeck) - entryPos(cur, activeDeck), 0, span);
            if (cur.improvBars) elapsed += Math.min(improvDone, cur.improvBars * g.bar);
        }
        let total = setlist.reduce((s, t) => s + planSeconds(t), 0);
        elapsed += showExtra;
        total += showExtra;
        timeEl.textContent = `${fmtHMS(elapsed)} / ${fmtHMS(total)}`;
        const pct = total > 0 ? clamp(elapsed / total * 100, 0, 100) : 0;
        $('show-timeline-fill').style.width = `${pct}%`;
        $('show-timeline-handle').style.left = `${pct}%`;
        const marker = $('show-timeline-explosion-marker');
        const ci = setlist.findIndex(t => CLIMAX.test(t.title));
        if (ci >= 0) {
            let until = showExtraBeforeClimax;
            for (let i = 0; i < ci; i++) until += planSeconds(setlist[i]);
            marker.style.display = 'block';
            marker.style.left = `${total > 0 ? clamp(until / total * 100, 0, 100) : 50}%`;
            marker.title = `Explosión: ${setlist[ci].title} (tema ${ci + 1}, a las ${fmtHMS(until)})`;
        } else marker.style.display = 'none';
    }

    const isCimiento = t => !!t && ((t.layer || '').toLowerCase() === 'cimiento' || IMPROV.test(t.title || ''));

    // Problemas de transición de un orden: dos CIMIENTOS seguidos o un salto de más de 3 BPM
    function orderViolations(seq) {
        const prev = setlist[activeTrackIndex], last = setlist[setlist.length - 1];
        const chain = [prev, ...seq, last].filter(Boolean);
        let v = 0;
        for (let i = 1; i < chain.length; i++) {
            if (isCimiento(chain[i - 1]) && isCimiento(chain[i])) v++;
            if (Math.abs((parseFloat(chain[i].bpm) || 0) - (parseFloat(chain[i - 1].bpm) || 0)) > 3) v++;
        }
        return v;
    }
    // Costo: nunca más problemas que el orden actual; después, la explosión en su lugar;
    // después, menos problemas; y por último, mover lo menos posible
    function orderLoss(seq, target, base) {
        const v = orderViolations(seq);
        const local = seq.findIndex(t => CLIMAX.test(t.title));
        const dist = Math.pow(activeTrackIndex + 1 + local - target, 2);
        let disp = 0;
        seq.forEach((t, i) => { disp += Math.pow((t.originalIndex || 0) - (activeTrackIndex + 1 + i), 2) * 0.01; });
        return (v > base ? (v - base) * 1e7 : 0) + dist * 1000 + v * 100 + disp;
    }

    // Recocido simulado sobre lo que queda (el último tema queda fijo)
    function solveOrder(target) {
        const start = activeTrackIndex + 1, end = setlist.length - 2;
        if (start >= end) return null;
        const pool = setlist.slice(start, end + 1);
        const base = orderViolations(pool);
        let cur = pool.slice(), curLoss = orderLoss(cur, target, base);
        let best = cur.slice(), bestLoss = curLoss;
        let temp = 100;
        for (let it = 0; it < 4000 && temp > 0.05; it++, temp *= 0.996) {
            const a = Math.floor(Math.random() * pool.length);
            let b = Math.floor(Math.random() * pool.length);
            if (a === b) b = (b + 1) % pool.length;
            const cand = cur.slice();
            [cand[a], cand[b]] = [cand[b], cand[a]];
            const l = orderLoss(cand, target, base);
            if (l < curLoss || Math.random() < Math.exp(-(l - curLoss) / temp)) {
                cur = cand; curLoss = l;
                if (l < bestLoss) { best = cand.slice(); bestLoss = l; }
            }
        }
        return orderViolations(best) <= base ? best : null;
    }

    function reorganizeShow(direction) {
        const ci = setlist.findIndex(t => CLIMAX.test(t.title));
        if (ci < 0) { status('NO HAY TEMA DE EXPLOSIÓN EN EL SETLIST'); return; }
        if (ci <= activeTrackIndex) { status('LA EXPLOSIÓN YA PASÓ'); return; }
        const minT = activeTrackIndex + 1, maxT = setlist.length - 2;
        let target = direction === 'advance' ? ci - 2 : ci + 2;
        if (direction === 'advance' && ci <= minT) { status('YA ESTÁ LO MÁS CERCA POSIBLE'); return; }
        if (direction === 'delay' && ci >= maxT) { status('YA ESTÁ LO MÁS LEJOS POSIBLE'); return; }
        target = clamp(target, minT, maxT);
        const seq = solveOrder(target);
        const local = seq ? seq.findIndex(t => CLIMAX.test(t.title)) : -1;
        const ni = activeTrackIndex + 1 + local;
        if (!seq || (direction === 'advance' ? ni >= ci : ni <= ci)) { status('NO SE PUEDE MOVER SIN EMPEORAR LAS TRANSICIONES'); return; }
        const start = activeTrackIndex + 1;
        seq.forEach((t, i) => { setlist[start + i] = t; });
        renderSetlist();
        prepareNext();
        status(`EXPLOSIÓN ${direction === 'advance' ? 'ADELANTADA' : 'RETRASADA'} AL TEMA ${ni + 1}`);
    }

    // -------------------------------------------------------------------------
    // HUD
    // -------------------------------------------------------------------------
    let statusUntil = 0;
    function status(text) {
        const el = $('status-text');
        if (!el) return;
        el.textContent = String(text).toUpperCase();
        statusUntil = performance.now() + 5000;
    }
    function flashMsg(text) {
        const el = $('app-flash');
        if (!el) { status(text); return; }
        el.textContent = text;
        el.classList.add('show');
        clearTimeout(flashMsg.t);
        flashMsg.t = setTimeout(() => el.classList.remove('show'), 3500);
    }

    function updateDeckVolumes() {
        let ga = 1, gb = 0;
        if (engine && engine.ready) {
            [ga, gb] = engine.crossfaderGains();
            if (engine.deck('A')) ga *= engine.deck('A').state.fader;
            if (engine.deck('B')) gb *= engine.deck('B').state.fader;
        }
        const fa = $('deck-a-vol-fill'), fb = $('deck-b-vol-fill');
        if (fa) fa.style.width = `${Math.min(1, ga) * 100}%`;
        if (fb) fb.style.width = `${Math.min(1, gb) * 100}%`;
    }

    let lastHud = 0, lastFlow = 0;
    const ROLE_CLASS = { 'AL AIRE': 'aire', ENTRANDO: 'entra', LISTO: 'listo', SONANDO: 'suena', 'PRÓXIMO': 'prox' };
    function updateHud(force) {
        const now = performance.now();
        if (!force && now - lastHud < 90) return;
        lastHud = now;
        const d = D();
        ['A', 'B'].forEach(id => {
            const t = deckLoaded[id];
            const lid = id.toLowerCase();
            const box = $(`hud-deck-${lid}`);
            if (!box) return;
            const playing = isDeckPlaying(id);
            const role = transitionTo === id ? 'ENTRANDO' : id === activeDeck ? (playing ? 'AL AIRE' : 'LISTO') : (playing ? 'SONANDO' : 'PRÓXIMO');
            box.classList.toggle('active-deck', id === activeDeck);
            box.classList.toggle('incoming', transitionTo === id);
            setText(`deck-${lid}-role`, role);
            // El mismo estado en la cabecera del deck de la consola
            const roleEl = $(`mx-role-${id}`);
            if (roleEl) {
                setText(`mx-role-${id}`, role);
                const cls = `mx-deck-role r-${ROLE_CLASS[role]}`;
                if (roleEl.className !== cls) roleEl.className = cls;
            }
            setText(`deck-${lid}-title`, t ? t.title : '—');
            let meta = '';
            if (t && d && d.hasTrack(id)) {
                const p = d.pos(id), dur = players[id].duration || 0;
                const rem = Math.max(0, dur - p);
                meta = `${fmtClock(p)} · −${fmtClock(rem)} · ${d.effectiveBpm(id).toFixed(1)} BPM`;
                box.classList.toggle('ending', playing && id === activeDeck && rem < 30);
            }
            setText(`deck-${lid}-meta`, meta);
        });
        // Al aire
        const id = activeDeck, t = deckLoaded[id];
        const playBtn = $('btn-play-pause');
        const playingAny = anyPlaying();
        if (playBtn) {
            const want = playingAny ? 'pause' : 'play';
            if (playBtn.dataset.state !== want) {
                playBtn.dataset.state = want;
                playBtn.innerHTML = playingAny ? '<i class="fa-solid fa-pause"></i> PAUSA' : '<i class="fa-solid fa-play"></i> PLAY';
                playBtn.classList.toggle('playing', playingAny);
            }
        }
        if (t && d && d.hasTrack(id)) {
            const bi = d.barInfo(id);
            const bar = Math.max(1, bi.bar);
            const toExit = exitBarOf(t) - bar;
            setText('hud-bpm', d.effectiveBpm(id).toFixed(1));
            setText('abs-bar-num', String(bar));
            const ph = ((bar - 1) % 16) + 1;
            setText('phrasing-num', String(ph));
            const fill = $('phrasing-fill');
            if (fill) fill.style.width = `${Math.min(100, (ph - 1 + (Math.max(0, bi.beat) + bi.frac) / 4) / 16 * 100)}%`;
            setText('hud-exit', toExit > 0 ? `salida en ${toExit} comp.` : 'salida');
        } else {
            setText('hud-bpm', '—');
            setText('abs-bar-num', '—');
            setText('phrasing-num', '—');
            setText('hud-exit', '');
        }
        // Crossfader en pantalla (lo mueven el piloto y el controlador)
        const xf = $('crossfader');
        if (xf && engine && engine.ready && document.activeElement !== xf) {
            const v = String(Math.round(engine.state.crossfader * 1000));
            if (xf.value !== v) xf.value = v;
        }
        updateDeckVolumes();
        if (now > statusUntil) {
            const def = playingAny && t ? `AL AIRE: ${t.title}` : t ? 'LISTO' : 'SIN TEMA';
            setText('status-text', def.toUpperCase());
        }
        if (force || now - lastFlow > 500) { updateShowFlow(); lastFlow = now; }
    }
    function setText(id, txt) { const el = $(id); if (el && el.textContent !== txt) el.textContent = txt; }

    function updateNotes() {
        const cur = setlist[activeTrackIndex];
        const next = setlist[activeTrackIndex + 1];
        setText('theatrical-content', cur ? (cur.intro || '—') : '—');
        setText('theatrical-title', cur ? `${cur.title}${cur.improvBars ? ` · IMPROVISACIÓN ×${IMPROV_FACTOR}` : ''}` : '');
        const nx = $('theatrical-next');
        if (nx) {
            nx.innerHTML = next ? `<b>PRÓXIMO:</b> ${escapeHtml(next.title)}${next.intro ? ` — ${escapeHtml(next.intro)}` : ''}` : '<b>ÚLTIMO TEMA DEL SETLIST</b>';
            nx.classList.toggle('soon', !!transitionTo);
        }
    }

    // -------------------------------------------------------------------------
    // Biblioteca → setlist
    // -------------------------------------------------------------------------
    const fmtClock = s => { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
    const fmtHMS = s => { s = Math.max(0, Math.round(s || 0)); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const csvKey = lib => (lib.key && lib.camelot ? `${lib.key} (${lib.camelot.replace('A', 'm').replace('B', 'd')})` : (lib.key || ''));

    function libraryToSetlistItem(lib) {
        const title = lib.title || lib.filename || 'Sin título';
        const entryBar = parseInt(lib.entryBar) || 1;
        const exitBar = parseInt(lib.exitBar) || 64;
        return {
            id: `lib-${lib.id}-${Math.random().toString(36).slice(2, 7)}`,
            title, artist: lib.artist || 'Artista desconocido',
            bpm: lib.bpm ? Math.round(lib.bpm * 100) / 100 : 124,
            layer: lib.layer || 'Textura', energy: parseInt(lib.energy) || 3, key: csvKey(lib),
            entryBar, exitBar, improvBars: IMPROV.test(title) ? (exitBar - entryBar) * (IMPROV_FACTOR - 1) : 0,
            intro: lib.notes || '', libraryId: lib.id, youtubeId: lib.youtubeId || null,
            originalIndex: setlist.length
        };
    }

    // Coloca un tema en un deck: en el deck libre pasa a ser el próximo; en el activo (parado), el actual
    function placeOnDeck(item, deckId, existingIndex) {
        if (transitionTo) return { ok: false, msg: 'Esperá a que termine la mezcla' };
        const idle = other(activeDeck);
        const target = deckId || (anyPlaying() ? idle : activeDeck);
        if (isDeckPlaying(target)) return { ok: false, msg: `El deck ${target} está sonando: cargalo en el otro` };
        ensureAudioEngine();
        if (existingIndex !== undefined && existingIndex >= 0) {
            if (target === activeDeck && !anyPlaying()) { makeCurrent(existingIndex); return { ok: true, msg: `"${item.title}" en el deck ${target}` }; }
            setlist.splice(existingIndex, 1);
            if (existingIndex < activeTrackIndex) activeTrackIndex--;
        }
        if (target === activeDeck) {
            if (anyPlaying()) { loadOnDeck(target, item); return { ok: true, msg: `"${item.title}" cargado en el deck ${target}` }; }
            setlist.splice(activeTrackIndex, 0, item);
            renderSetlist();
            makeCurrent(activeTrackIndex);
        } else {
            setlist.splice(activeTrackIndex + 1, 0, item);
            renderSetlist();
            prepareNext();
        }
        return { ok: true, msg: `"${item.title}" cargado en el deck ${target}` };
    }

    // Temas del CSV sin ID: se enlazan por título con la biblioteca
    function linkByTitle() {
        const lib = window.djLibrary;
        if (!lib) return 0;
        const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
        const all = lib.all().map(t => ({ t, n: norm(t.title) }));
        let n = 0;
        setlist.forEach(item => {
            if (libIdOf(item)) return;
            const want = norm(item.title);
            const hit = want && all.find(x => x.n && (x.n === want || x.n.includes(want) || want.includes(x.n)));
            if (hit) { item.libraryId = hit.t.id; n++; }
        });
        return n;
    }

    // -------------------------------------------------------------------------
    // Inicio
    // -------------------------------------------------------------------------
    function bind(id, ev, fn) { const el = $(id); if (el) el.addEventListener(ev, fn); }

    let renderQueued = false;
    function renderSetlistSoon() {
        if (renderQueued) return;
        renderQueued = true;
        setTimeout(() => { renderQueued = false; renderSetlist(); }, 120);
    }

    function init() {
        players.A = $('local-player-a');
        players.B = $('local-player-b');
        ['A', 'B'].forEach(id => {
            const el = players[id];
            el.addEventListener('ended', () => onEnded(id));
            ['play', 'pause'].forEach(ev => el.addEventListener(ev, () => updateHud(true)));
            // Arranque lento: si el tema ya sonaba cuando llegó la biblioteca, se carga bien al pararlo
            el.addEventListener('pause', () => { if (blindLoad[id] && libraryReady) setTimeout(() => reloadBlind(id), 700); });
        });
        // El motor se crea con el primer gesto (política de audio del navegador)
        const unlock = () => { ensureAudioEngine(); };
        document.addEventListener('pointerdown', unlock, { once: true, capture: true });
        document.addEventListener('keydown', unlock, { once: true, capture: true });

        bind('btn-play-pause', 'click', togglePlayPause);
        bind('btn-cue', 'click', cueActive);
        bind('btn-import', 'click', () => importSetlist(true));
        bind('btn-save-setlist', 'click', saveSetlist);
        bind('btn-analyze-track', 'click', analyzeSelected);
        bind('btn-apply-track', 'click', applyMarks);
        bind('btn-mark-in', 'click', () => markHere('in'));
        bind('btn-mark-out', 'click', () => markHere('out'));
        bind('btn-flow-delay', 'click', () => reorganizeShow('delay'));
        bind('btn-flow-advance', 'click', () => reorganizeShow('advance'));
        bind('search-tracks-input', 'input', renderSetlist);
        ['edit-entry', 'edit-exit'].forEach(id => bind(id, 'keydown', e => { if (e.key === 'Enter') applyMarks(); }));
        const xf = $('crossfader');
        if (xf) {
            xf.addEventListener('input', () => setCrossfader(parseInt(xf.value) / 1000));
            xf.addEventListener('dblclick', () => setCrossfader(0.5));
        }
        if (window.djMidi) {
            window.djMidi.register('xfader', { label: 'Crossfader', type: 'range', set: v => setCrossfader(v) });
            window.djMidi.register('transport.play', { label: 'PLAY/PAUSA general', type: 'button', press: togglePlayPause });
        }

        // Teclado: espacio = play/pausa, E = extender, Y = mezclar ya, P = piloto
        document.addEventListener('keydown', e => {
            if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
            if (document.body.classList.contains('library-open') && e.key !== ' ') return;
            const pilot = window.djPilot;
            const k = e.key.toLowerCase();
            if (e.key === ' ') { togglePlayPause(); e.preventDefault(); }
            else if (k === 'e' && pilot) { pilot.toggleExtender(); e.preventDefault(); }
            else if (k === 'y' && pilot) { pilot.mixNow(); e.preventDefault(); }
            else if (k === 'p' && pilot) { pilot.setEnabled(!pilot.isEnabled()); e.preventDefault(); }
        });

        setInterval(() => updateHud(false), 100);
        importSetlist(false);
    }

    window.getDeckTrack = id => deckLoaded[id] || null;
    window.updateDeckVolumes = updateDeckVolumes;
    window.djApp = {
        state: () => ({ activeDeck, isPlaying: isDeckPlaying(activeDeck), isTransitioning: !!transitionTo, activeTrackIndex, cursor }),
        deckTrack: id => deckLoaded[id] || null,
        getSetlist: () => setlist,
        ensureAudioEngine,
        setDeckPlaying, promoteDeck, setCrossfader, togglePlayPause,
        prepareNext, skipNext, appendCompatible,
        beginTransition, endTransition, abortTransition,
        addShowTime, status, browse, loadSelected, exitBarOf,
        refreshSetlist: renderSetlist,
        loadLibraryTrack: (lib, deckId) => placeOnDeck(libraryToSetlistItem(lib), deckId),
        loadSetlistIndexTo: (index, deckId) => (setlist[index] ? placeOnDeck(setlist[index], deckId, index) : { ok: false, msg: 'Tema inexistente' }),
        addToSetlist(lib, mode) {
            const item = libraryToSetlistItem(lib);
            if (mode === 'next' && setlist.length) { setlist.splice(activeTrackIndex + 1, 0, item); renderSetlist(); prepareNext(); }
            else { setlist.push(item); renderSetlist(); if (setlist.length === 1) makeCurrent(0); }
        },
        replaceSetlist(libTracks) {
            const items = libTracks.map(libraryToSetlistItem);
            items.forEach((it, i) => { it.originalIndex = i; });
            const cur = setlist[activeTrackIndex];
            const live = anyPlaying() && cur;
            setlist = live ? [cur, ...items] : items;
            activeTrackIndex = 0;
            cursor = -1;
            renderSetlist();
            if (live) prepareNext(); else if (setlist.length) makeCurrent(0);
        },
        // Reordena lo que queda después del tema actual (ids de los ítems del setlist)
        reorderRemaining(ids) {
            const head = setlist.slice(0, activeTrackIndex + 1);
            const rest = setlist.slice(activeTrackIndex + 1);
            const byId = new Map(rest.map(t => [t.id, t]));
            const ordered = ids.map(id => byId.get(id)).filter(Boolean);
            setlist = head.concat(ordered, rest.filter(t => !ordered.includes(t)));
            renderSetlist();
            prepareNext();
        },
        applyAnalysisToSetlist() {
            let n = 0;
            setlist.forEach(item => {
                const lib = libOf(item);
                if (!lib || !lib.analyzed) return;
                item.bpm = Math.round(lib.bpm * 100) / 100;
                item.key = csvKey(lib);
                item.libraryId = lib.id;
                n++;
            });
            renderSetlist();
            return n;
        },
        onLibraryLoaded() {
            const first = !libraryReady;
            libraryReady = true;
            linkByTitle();
            if (D()) ['A', 'B'].forEach(id => { if (players[id] && players[id].src) D().refresh(id); });
            if (first && !decksReady) loadInitialDecks();
            ['A', 'B'].forEach(id => { if (blindLoad[id]) reloadBlind(id); });
            renderSetlist();
        }
    };

    document.addEventListener('DOMContentLoaded', init);
})();
