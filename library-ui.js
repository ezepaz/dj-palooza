// =============================================================================
// DJ PALOOZA — Biblioteca
// Colección escaneada por el servidor, setlist del show y playlists.
// Tabla ordenable y filtrable, compatibilidad armónica con el deck que suena,
// carga a decks y armado de sets con la lógica de dj-palooza (set_builder.py).
// =============================================================================

(function () {
    'use strict';

    const state = {
        tracks: [], byId: new Map(), playlists: [],
        view: { type: 'collection' },       // collection | setlist | history | playlist(id)
        search: '', sortKey: null, sortDir: 1,
        filters: { compat: false, bpmMin: '', bpmMax: '', energy: '', layer: '' },
        selected: new Set(), lastClicked: null,
        analysis: null, open: false, lastResult: null,
        history: [], historyLoaded: false
    };
    const LAYERS = ['', 'Textura', 'Cimiento', 'Puente'];
    // Camelot -> nombre de tonalidad (para correcciones manuales)
    const CAMELOT_NAMES = {
        '1A': 'G#m', '2A': 'D#m', '3A': 'A#m', '4A': 'Fm', '5A': 'Cm', '6A': 'Gm', '7A': 'Dm', '8A': 'Am', '9A': 'Em', '10A': 'Bm', '11A': 'F#m', '12A': 'C#m',
        '1B': 'B', '2B': 'F#', '3B': 'C#', '4B': 'G#', '5B': 'D#', '6B': 'A#', '7B': 'F', '8B': 'C', '9B': 'G', '10B': 'D', '11B': 'A', '12B': 'E'
    };
    const $ = sel => document.querySelector(sel);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const app = () => window.djApp || {};

    // -------------------------------------------------------------------------
    // Datos
    // -------------------------------------------------------------------------
    async function api(path, body) {
        const opts = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
        const res = await fetch(path, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
        return data;
    }

    async function loadLibrary() {
        try {
            const data = await api('api/library');
            const prev = state.byId;
            state.tracks = data.tracks || [];
            state.byId = new Map(state.tracks.map(t => [t.id, t]));
            state.musicDirs = data.musicDirs || [];
            // Temas recién analizados: refrescar decks que los tengan cargados
            state.tracks.forEach(t => {
                const old = prev.get(t.id);
                if (old && !old.analyzed && t.analyzed && window.djDecks) window.djDecks.invalidate(t.id);
            });
            if (app().onLibraryLoaded) app().onLibraryLoaded();
        } catch (e) {
            console.warn('Biblioteca no disponible (¿server.py actualizado?):', e.message);
        }
        render();
    }

    async function loadPlaylists() {
        try { state.playlists = (await api('api/playlists')).playlists || []; } catch (e) { state.playlists = []; }
        renderSidebar();
    }

    async function pollAnalysis() {
        try {
            const s = await api('api/analyze/status');
            const wasRunning = state.analysis && state.analysis.running;
            state.analysis = s;
            renderAnalysisStatus();
            if (s.running) {
                if (!pollAnalysis.n || ++pollAnalysis.n % 4 === 0) loadLibrary();
                pollAnalysis.n = pollAnalysis.n || 1;
                setTimeout(pollAnalysis, 2500);
            } else if (wasRunning) {
                loadLibrary();
            }
        } catch (e) { /* servidor viejo */ }
    }

    // -------------------------------------------------------------------------
    // Utilidades musicales
    // -------------------------------------------------------------------------
    function camelotOf(x) {
        if (!x) return null;
        const v = x.camelot || x.key || '';
        const m = /(\d{1,2})\s*([ABabmMdD])/.exec(v);
        if (!m) return null;
        const letter = /[aAmM]/.test(m[2]) ? 'A' : 'B';
        return { n: parseInt(m[1]), l: letter, txt: `${parseInt(m[1])}${letter}` };
    }
    function harmonicDistance(a, b) {
        const ca = camelotOf(a), cb = camelotOf(b);
        if (!ca || !cb) return null;
        const step = Math.min((ca.n - cb.n + 12) % 12, (cb.n - ca.n + 12) % 12);
        if (ca.l === cb.l) return step <= 2 ? step : 3 + step;
        return step === 0 ? 1 : 3 + step;
    }
    function setlistLayer(libId) {
        const sl = app().getSetlist ? app().getSetlist() : [];
        const item = sl.find(s => (s.libraryId || s.youtubeId) === libId);
        return item ? item.layer : '';
    }
    const layerOf = t => t.layer || setlistLayer(t.id) || '';
    const fmtDur = s => (s ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '');

    // Tema de referencia para la compatibilidad: el que suena en el deck activo
    function referenceTrack() {
        const st = app().state ? app().state() : null;
        if (!st || !window.getDeckTrack) return null;
        const tr = window.getDeckTrack(st.activeDeck);
        if (!tr) return null;
        const libId = window.djDecks ? window.djDecks.libIdFor(tr) : null;
        const lib = libId ? state.byId.get(libId) : null;
        const ed = window.djEngine && window.djEngine.ready && window.djEngine.deck(st.activeDeck);
        const rate = ed ? ed.getRate() : 1;
        return {
            title: tr.title, camelot: (lib && lib.camelot) || tr.key,
            bpm: ((lib && lib.bpm) || parseFloat(tr.bpm) || 0) * rate
        };
    }

    function compat(t, ref) {
        if (!ref || !ref.bpm) return null;
        const bpm = parseFloat(t.bpm);
        const hd = harmonicDistance(t, ref);
        const bpmOk = bpm && (Math.abs(bpm - ref.bpm) / ref.bpm <= 0.06 || Math.abs(bpm * 2 - ref.bpm) / ref.bpm <= 0.06 || Math.abs(bpm / 2 - ref.bpm) / ref.bpm <= 0.06);
        if (hd !== null && hd <= 1 && bpmOk) return 'good';
        if ((hd !== null && hd <= 2 && bpmOk) || (hd !== null && hd <= 1)) return 'ok';
        return bpmOk ? 'tempo' : null;
    }

    // -------------------------------------------------------------------------
    // Filas según la vista
    // -------------------------------------------------------------------------
    const fmtWhen = ts => {
        const d = new Date(ts * 1000), now = new Date();
        const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        return d.toDateString() === now.toDateString() ? hm : `${d.getDate()}/${d.getMonth() + 1} ${hm}`;
    };

    function rowsForView() {
        const v = state.view;
        if (v.type === 'history') {
            return state.history.map((h, i) => {
                const t = state.byId.get(h.trackId);
                return {
                    key: `${h.trackId}#h${i}`, pos: fmtWhen(h.playedAt), lib: t || null, set: null, ...metaOf(t),
                    title: t ? t.title : (h.title || h.trackId), artist: t ? t.artist : (h.artist || ''),
                    bpm: t && t.bpm, camelot: (t && t.camelot) || '', energy: t && t.energy, layer: t ? layerOf(t) : '',
                    duration: t && t.duration, ext: t && t.ext, analyzed: t && t.analyzed, playable: !!t
                };
            });
        }
        if (v.type === 'setlist') {
            const sl = app().getSetlist ? app().getSetlist() : [];
            return sl.map((s, i) => {
                const libId = window.djDecks ? window.djDecks.libIdFor(s) : null;
                const lib = libId ? state.byId.get(libId) : null;
                return {
                    key: s.id, pos: i + 1, lib, set: s, ...metaOf(lib),
                    title: s.title, artist: s.artist,
                    bpm: lib && lib.bpm ? lib.bpm : parseFloat(s.bpm),
                    camelot: (lib && lib.camelot) || (camelotOf(s) || {}).txt || '',
                    energy: s.energy, layer: s.layer, duration: lib ? lib.duration : null,
                    ext: lib ? lib.ext : (s.youtubeId ? 'yt' : ''), analyzed: lib ? lib.analyzed : false,
                    playable: !!lib
                };
            });
        }
        let list = state.tracks;
        if (v.type === 'playlist') {
            const pl = state.playlists.find(p => p.id === v.id);
            list = pl ? pl.trackIds.map(id => state.byId.get(id)).filter(Boolean) : [];
        }
        return list.map((t, i) => ({
            key: v.type === 'playlist' ? `${t.id}#${i}` : t.id, pos: i + 1, lib: t, set: null, ...metaOf(t),
            title: t.title, artist: t.artist, bpm: t.bpm, camelot: t.camelot || '',
            energy: t.energy, layer: layerOf(t), duration: t.duration, ext: t.ext,
            analyzed: t.analyzed, playable: true
        }));
    }

    // Datos del tema que vienen de rekordbox o que pone el usuario (género, estrellas, color...)
    function metaOf(t) {
        if (!t) return {};
        return {
            genre: t.genre || '', album: t.album || '', year: t.year || '', label: t.label || '', comment: t.comment || '',
            rating: t.rating || 0, color: t.color || '',
            plays: (t.plays || 0) + (t.rbPlayCount || 0), ownPlays: t.plays || 0, rbPlays: t.rbPlayCount || 0, lastPlayed: t.lastPlayed || null
        };
    }

    function filteredRows() {
        const ref = referenceTrack();
        const f = state.filters;
        const q = state.search.trim().toLowerCase();
        let rows = rowsForView().map(r => Object.assign(r, { compat: compat(r, ref) }));
        rows = rows.filter(r => {
            if (q && !(`${r.title} ${r.artist} ${r.camelot} ${r.layer} ${r.genre || ''} ${r.album || ''} ${r.label || ''} ${r.comment || ''} ${r.year || ''}`.toLowerCase().includes(q))) return false;
            if (f.compat && !(r.compat === 'good' || r.compat === 'ok')) return false;
            if (f.bpmMin && !(r.bpm >= parseFloat(f.bpmMin))) return false;
            if (f.bpmMax && !(r.bpm <= parseFloat(f.bpmMax))) return false;
            if (f.energy && String(r.energy) !== f.energy) return false;
            if (f.layer && (r.layer || '').toLowerCase() !== f.layer.toLowerCase()) return false;
            return true;
        });
        if (state.sortKey) {
            const k = state.sortKey, dir = state.sortDir;
            const val = r => k === 'compat' ? ({ good: 0, ok: 1, tempo: 2 }[r.compat] ?? 3)
                : k === 'camelot' ? (camelotOf(r) ? camelotOf(r).n * 2 + (camelotOf(r).l === 'B' ? 1 : 0) : 99)
                : r[k];
            rows.sort((a, b) => {
                const x = val(a), y = val(b);
                if (x == null || x === '') return 1;
                if (y == null || y === '') return -1;
                return (typeof x === 'string' ? x.localeCompare(y, 'es', { sensitivity: 'base' }) : x - y) * dir;
            });
        }
        return rows;
    }

    // -------------------------------------------------------------------------
    // Render
    // -------------------------------------------------------------------------
    function build() {
        const host = document.createElement('section');
        host.id = 'library-view';
        host.className = 'lib-view glass';
        host.innerHTML = `
            <aside class="lib-sidebar">
                <div class="lib-side-title"><i class="fa-solid fa-database"></i> BIBLIOTECA</div>
                <div id="lib-side-list"></div>
                <div class="lib-side-foot">
                    <div id="lib-analysis-status" class="lib-analysis"></div>
                    <button type="button" class="mx-btn" id="lib-scan" title="Buscar temas nuevos en las carpetas de música"><i class="fa-solid fa-rotate"></i> Re-escanear</button>
                    <button type="button" class="mx-btn" id="lib-analyze-all" title="Analizar los temas pendientes"><i class="fa-solid fa-wave-square"></i> Analizar pendientes</button>
                    <div class="lib-dirs" id="lib-dirs"></div>
                    <div class="lib-rb">
                        <div class="lib-side-head" title="Integración opcional por el XML oficial de rekordbox">REKORDBOX (OPCIONAL)</div>
                        <button type="button" class="mx-btn" id="lib-rb-import" title="rekordbox: File > Export Collection in xml format, y elegí ese archivo"><i class="fa-solid fa-file-import"></i> Importar XML</button>
                        <button type="button" class="mx-btn" id="lib-rb-export" title="Genera un XML que rekordbox puede importar (playlist o set abierto, o toda la colección)"><i class="fa-solid fa-file-export"></i> Exportar XML</button>
                        <button type="button" class="mx-btn" id="lib-rb-revert" title="Quitar los datos importados de rekordbox y volver al análisis de dj-palooza"><i class="fa-solid fa-rotate-left"></i> Revertir importación</button>
                        <input type="file" id="lib-rb-file" accept=".xml,text/xml" hidden>
                        <div class="lib-rb-status" id="lib-rb-status"></div>
                    </div>
                </div>
            </aside>
            <div class="lib-main">
                <div class="lib-toolbar">
                    <div class="lib-search"><i class="fa-solid fa-magnifying-glass"></i><input id="lib-search" type="text" placeholder="Buscar título, artista, género, álbum, sello, tono o tipo…"></div>
                    <div class="lib-pv-box" id="lib-pv-box" title="Preescucha: va por los auriculares (salida split o placa de 4 canales). Con salida estéreo, solo con los decks parados">
                        <button type="button" class="mx-btn" id="lib-pv-btn" title="Preescuchar el tema elegido (o el ▶ de cada fila)"><i class="fa-solid fa-headphones"></i></button>
                        <div class="lib-pv-info"><span id="lib-pv-title">Preescucha</span><div class="lib-pv-bar" id="lib-pv-bar"><i id="lib-pv-pos"></i></div></div>
                        <span class="lib-pv-time" id="lib-pv-time"></span>
                        <audio id="lib-preview" preload="auto"></audio>
                    </div>
                    <button type="button" class="mx-btn" id="lib-f-compat" title="Solo temas compatibles (tono ±1 y tempo ±6 %) con el deck que está sonando"><i class="fa-solid fa-circle-nodes"></i> COMPATIBLES</button>
                    <label class="lib-f">BPM <input id="lib-f-bpm-min" type="number" min="40" max="220" placeholder="mín"> – <input id="lib-f-bpm-max" type="number" min="40" max="220" placeholder="máx"></label>
                    <label class="lib-f">E <select id="lib-f-energy"><option value="">todas</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>
                    <label class="lib-f">TIPO <select id="lib-f-layer"><option value="">todos</option><option>Textura</option><option>Cimiento</option><option>Puente</option></select></label>
                    <span class="lib-grow"></span>
                    <button type="button" class="mx-btn lib-close" id="lib-close" title="Cerrar biblioteca (L o Esc)"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="lib-actions" id="lib-actions"></div>
                <div class="lib-table-wrap"><table class="lib-table"><thead id="lib-thead"></thead><tbody id="lib-tbody"></tbody></table></div>
                <div class="lib-statusbar" id="lib-statusbar"></div>
            </div>`;
        const workspace = document.querySelector('.app-workspace');
        workspace.parentNode.insertBefore(host, workspace.nextSibling);

        $('#lib-search').addEventListener('input', e => { state.search = e.target.value; renderTable(); });
        $('#lib-f-compat').addEventListener('click', () => { state.filters.compat = !state.filters.compat; renderTable(); });
        [['#lib-f-bpm-min', 'bpmMin'], ['#lib-f-bpm-max', 'bpmMax'], ['#lib-f-energy', 'energy'], ['#lib-f-layer', 'layer']].forEach(([sel, k]) =>
            $(sel).addEventListener('input', e => { state.filters[k] = e.target.value; renderTable(); }));
        $('#lib-close').addEventListener('click', () => setOpen(false));
        $('#lib-pv-btn').addEventListener('click', () => {
            if (preview.id && !$('#lib-preview').paused) { stopPreview(); return; }
            const key = state.lastClicked || Array.from(state.selected)[0];
            const row = (state.visible || []).find(r => r.key === key);
            if (row && row.lib) startPreview(row.lib.id); else status('Elegí un tema para preescuchar', 'warn');
        });
        $('#lib-pv-bar').addEventListener('pointerdown', e => {
            const el = $('#lib-preview');
            if (!preview.id || !el.duration) return;
            const r = e.currentTarget.getBoundingClientRect();
            el.currentTime = clampPv((e.clientX - r.left) / r.width) * el.duration;
        });
        setInterval(previewTick, 250);
        $('#lib-scan').addEventListener('click', rescan);
        $('#lib-analyze-all').addEventListener('click', async () => {
            try { state.analysis = await api('api/analyze', {}); renderAnalysisStatus(); pollAnalysis(); }
            catch (e) { status(`No se pudo iniciar el análisis: ${e.message}`, 'err'); }
        });

        // ---- rekordbox (opcional) ----
        const rbFile = $('#lib-rb-file');
        $('#lib-rb-import').addEventListener('click', () => rbFile.click());
        rbFile.addEventListener('change', () => { if (rbFile.files[0]) rekordboxImport(rbFile.files[0]); rbFile.value = ''; });
        $('#lib-rb-export').addEventListener('click', () => {
            const v = state.view;
            const q = v.type === 'playlist' ? `?playlists=${v.id}` : '';
            window.location.href = `api/rekordbox/export${q}`;
            status(v.type === 'playlist' ? 'Exportando la playlist abierta…' : 'Exportando toda la colección…');
        });
        $('#lib-rb-revert').addEventListener('click', async () => {
            if (!confirm('¿Quitar BPM, grilla, tonalidad y datos importados de rekordbox? (los hot cues y playlists quedan; lo guardado del XML también)')) return;
            try {
                const r = await api('api/rekordbox/revert', {});
                await loadLibrary();
                ['A', 'B'].forEach(id => window.djDecks && window.djDecks.D[id].libId && window.djDecks.invalidate(window.djDecks.D[id].libId));
                status(`${r.reverted} temas volvieron al análisis de dj-palooza`);
            } catch (e) { status(e.message, 'err'); }
        });

        const toggle = document.getElementById('btn-library-toggle');
        if (toggle) toggle.addEventListener('click', () => setOpen(!state.open));
        document.addEventListener('keydown', e => {
            // Esc funciona también desde el buscador: primero borra la búsqueda, después cierra
            if (e.key === 'Escape' && state.open) {
                const box = $('#lib-search');
                if (box && e.target === box && box.value) { box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); }
                else setOpen(false);
                e.preventDefault();
                return;
            }
            if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === 'l' || e.key === 'L') { setOpen(!state.open); e.preventDefault(); }
            if (e.key === 'Enter' && state.open && state.selected.size) { loadSelectedTo(null); e.preventDefault(); }
        });
        // La compatibilidad depende del deck que suena: refrescar cada tanto
        setInterval(() => { if (state.open) renderTable(); }, 4000);
    }

    function setOpen(open) {
        state.open = open;
        document.body.classList.toggle('library-open', open);
        const t = document.getElementById('btn-library-toggle');
        if (t) t.classList.toggle('active', open);
        if (open) { render(); setTimeout(() => $('#lib-search') && $('#lib-search').focus(), 50); }
        else if (preview.id) stopPreview();
        else if (document.activeElement && document.activeElement.id === 'lib-search') document.activeElement.blur(); // vuelven los atajos
        window.dispatchEvent(new Event('resize'));
    }

    async function loadHistory() {
        try {
            state.history = (await api('api/history')).history || [];
            state.historyLoaded = true;
        } catch (e) { state.history = []; }
        if (state.open) render();
    }

    function render() {
        if (state.view.type === 'history' && !state.historyLoaded) { state.historyLoaded = true; loadHistory(); }
        renderSidebar();
        renderTable();
        renderAnalysisStatus();
        renderDirs();
        if (state.open && !state.rbLoaded) loadRbStatus();
    }

    // Carpetas de música: las agregadas desde acá se pueden sacar
    function renderDirs() {
        const dirs = $('#lib-dirs');
        if (!dirs) return;
        const extra = new Set((state.rb && state.rb.extraDirs) || []);
        dirs.innerHTML = (state.musicDirs || []).map(d => `<span class="lib-dir" title="${esc(d)}">${esc(d.split(/[\\/]/).pop() || d)}${extra.has(d)
            ? ` <button type="button" class="lib-dir-x" data-rmdir="${esc(d)}" title="Sacar esta carpeta de la biblioteca">×</button>` : ''}</span>`).join(' · ');
        dirs.querySelectorAll('[data-rmdir]').forEach(b => b.addEventListener('click', () => changeFolders({ remove: [b.dataset.rmdir] })));
    }

    // Lo guardado de rekordbox (aunque se desinstale): cuántos temas y qué carpetas faltan agregar
    async function loadRbStatus() {
        state.rbLoaded = true;
        try { state.rb = await api('api/rekordbox/status'); } catch (e) { state.rb = null; }
        renderRbStatus();
        renderDirs();
    }

    function renderRbStatus() {
        const el = $('#lib-rb-status');
        if (!el) return;
        const rb = state.rb;
        if (!rb || !rb.stored) {
            el.innerHTML = rb ? '<div class="lib-rb-line">Sin datos de rekordbox guardados: importá su XML.</div>' : '';
            return;
        }
        const missing = (rb.roots || []).filter(r => r.exists && r.count > r.inLibrary);
        el.innerHTML = `<div class="lib-rb-line" title="${rb.xml ? esc(`De ${rb.xml.file}`) : ''}"><i class="fa-solid fa-box-archive"></i> Guardados <b>${rb.stored}</b> temas de rekordbox · <b>${rb.inLibrary}</b> en tu biblioteca</div>`
            + missing.map(r => `<div class="lib-rb-root"><span title="${esc(r.path)}">${esc(r.path.split(/[\\/]/).pop())} · ${r.count - r.inLibrary} temas</span>
                <button type="button" class="mx-btn" data-addroot="${esc(r.path)}" title="Agregar esta carpeta: los temas entran con la grilla, la tonalidad, los cues y los datos de rekordbox, y se analizan de a poco">AGREGAR</button></div>`).join('');
        el.querySelectorAll('[data-addroot]').forEach(b => b.addEventListener('click', () => changeFolders({ add: [b.dataset.addroot] })));
    }

    async function changeFolders(body) {
        try {
            status(body.add ? 'Agregando la carpeta…' : 'Sacando la carpeta…');
            const r = await api('api/library/folders', body);
            await loadLibrary();
            await loadRbStatus();
            const rb = r.rekordbox || {};
            status(body.add ? `${r.added} temas nuevos${rb.applied ? ` (${rb.applied} con grilla, tonalidad y cues de rekordbox)` : ''}${r.copies ? ` · ${r.copies} copias que ya estaban` : ''} · se analizan de a poco`
                : `Carpeta sacada · ${r.total} temas en la biblioteca`, 'ok');
            pollAnalysis();
        } catch (e) { status(e.message, 'err'); }
    }

    function renderSidebar() {
        const el = $('#lib-side-list');
        if (!el) return;
        const sl = app().getSetlist ? app().getSetlist() : [];
        const item = (type, id, icon, name, count) => {
            const active = state.view.type === type && (type !== 'playlist' || state.view.id === id);
            return `<div class="lib-side-item ${active ? 'active' : ''}" data-type="${type}" data-id="${id || ''}">
                <i class="fa-solid ${icon}"></i><span>${esc(name)}</span><small>${count}</small></div>`;
        };
        const pls = state.playlists.filter(p => p.kind !== 'set');
        const sets = state.playlists.filter(p => p.kind === 'set');
        el.innerHTML =
            item('collection', '', 'fa-music', 'Colección', state.tracks.length) +
            item('setlist', '', 'fa-list-ol', 'Setlist del show', sl.length) +
            item('history', '', 'fa-clock-rotate-left', 'Historial', state.historyLoaded ? state.history.length : '') +
            `<div class="lib-side-head">PLAYLISTS <button type="button" class="mx-btn" data-new="playlist" title="Nueva playlist">+</button></div>` +
            (pls.map(p => item('playlist', p.id, 'fa-list', p.name, p.trackIds.length)).join('') || '<div class="lib-side-empty">Sin playlists</div>') +
            `<div class="lib-side-head">SETS ARMADOS <button type="button" class="mx-btn" data-new="set" title="Nuevo set">+</button></div>` +
            (sets.map(p => item('playlist', p.id, 'fa-diagram-project', p.name, p.trackIds.length)).join('') || '<div class="lib-side-empty">Sin sets</div>');
        el.querySelectorAll('.lib-side-item').forEach(n => n.addEventListener('click', () => {
            state.view = n.dataset.type === 'playlist' ? { type: 'playlist', id: parseInt(n.dataset.id) } : { type: n.dataset.type };
            state.selected.clear();
            state.sortKey = null;
            state.lastResult = null;
            render();
        }));
        el.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', async e => {
            e.stopPropagation();
            const kind = b.dataset.new;
            const name = prompt(kind === 'set' ? 'Nombre del set:' : 'Nombre de la playlist:');
            if (!name) return;
            const ids = Array.from(state.selected).map(k => k.split('#')[0]).filter(id => state.byId.has(id));
            const pl = await api('api/playlists', { name, kind, trackIds: ids });
            await loadPlaylists();
            state.view = { type: 'playlist', id: pl.id };
            render();
        }));
        // Soltar temas sobre una playlist de la barra lateral
        el.querySelectorAll('.lib-side-item[data-type="playlist"]').forEach(n => {
            n.addEventListener('dragover', e => { e.preventDefault(); n.classList.add('drop'); });
            n.addEventListener('dragleave', () => n.classList.remove('drop'));
            n.addEventListener('drop', e => {
                e.preventDefault(); n.classList.remove('drop');
                addToPlaylist(parseInt(n.dataset.id), dragIds());
            });
        });
    }

    function renderActions() {
        const el = $('#lib-actions');
        const v = state.view;
        const sel = state.selected.size;
        const plOptions = state.playlists.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
        let html = `
            <span class="lib-sel">${sel ? `${sel} seleccionado${sel > 1 ? 's' : ''}` : 'Doble clic: cargar en el deck libre'}</span>
            <button type="button" class="mx-btn" data-act="deckA" ${sel ? '' : 'disabled'}>→ DECK A</button>
            <button type="button" class="mx-btn" data-act="deckB" ${sel ? '' : 'disabled'}>→ DECK B</button>`;
        if (v.type !== 'setlist') {
            html += `
            <button type="button" class="mx-btn" data-act="next" ${sel ? '' : 'disabled'} title="Insertar como próximo tema del setlist">SIGUIENTE EN EL SET</button>
            <button type="button" class="mx-btn" data-act="append" ${sel ? '' : 'disabled'} title="Agregar al final del setlist">+ SETLIST</button>
            <select id="lib-add-pl" ${sel ? '' : 'disabled'}><option value="">Agregar a playlist…</option>${plOptions}</select>
            <button type="button" class="mx-btn" data-act="reanalyze" ${sel ? '' : 'disabled'} title="Volver a analizar los temas seleccionados">RE-ANALIZAR</button>`;
        }
        html += '<span class="lib-grow"></span>';
        if (v.type === 'playlist') {
            html += `
            <span class="lib-builder">
                <label title="El primer tema queda fijo"><input type="checkbox" id="lib-keep-first" checked> fijar 1º</label>
                <label title="El último tema queda fijo"><input type="checkbox" id="lib-keep-last"> fijar último</label>
                <label title="Salto máximo de BPM entre temas">±<input type="number" id="lib-max-jump" value="3" min="1" max="20" step="0.5"> BPM</label>
                <button type="button" class="mx-btn lib-build" data-act="build"><i class="fa-solid fa-wand-magic-sparkles"></i> ARMAR CON DJ-PALOOZA</button>
            </span>
            <button type="button" class="mx-btn" data-act="toSetlist" title="Reemplazar el setlist del show por esta lista">USAR COMO SETLIST</button>
            <button type="button" class="mx-btn" data-act="remove" ${sel ? '' : 'disabled'}>QUITAR</button>
            <button type="button" class="mx-btn" data-act="rename">RENOMBRAR</button>
            <button type="button" class="mx-btn" data-act="delete">BORRAR</button>`;
        } else if (v.type === 'setlist') {
            html += `
            <span class="lib-builder">
                <label title="Salto máximo de BPM entre temas">±<input type="number" id="lib-max-jump" value="3" min="1" max="20" step="0.5"> BPM</label>
                <button type="button" class="mx-btn lib-build" data-act="buildRest" title="Reordena los temas que faltan después del que está sonando"><i class="fa-solid fa-wand-magic-sparkles"></i> REORDENAR LO QUE FALTA</button>
            </span>
            <button type="button" class="mx-btn" data-act="applyAnalysis" title="Copiar BPM exacto y tonalidad del análisis al setlist">APLICAR ANÁLISIS</button>
            <button type="button" class="mx-btn" data-act="saveSet" title="Guardar el setlist actual como un set en la biblioteca">GUARDAR COMO SET</button>`;
        }
        el.innerHTML = html;
        el.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => action(b.dataset.act)));
        const addPl = $('#lib-add-pl');
        if (addPl) addPl.addEventListener('change', () => {
            if (addPl.value) addToPlaylist(parseInt(addPl.value), selectedLibIds());
            addPl.value = '';
        });
    }

    const COLS = [
        ['compat', '', 'Compatibilidad con el deck que suena'],
        ['pos', '#'], ['title', 'Título'], ['artist', 'Artista'], ['genre', 'Género'], ['bpm', 'BPM'], ['camelot', 'Tono'],
        ['energy', 'E', 'Energía 1-5 (clic para cambiar)'], ['layer', 'Tipo', 'Textura / Cimiento / Puente (clic para cambiar)'],
        ['rating', '★', 'Estrellas (clic en una estrella para ponerlas; en la misma, para sacarlas)'],
        ['plays', 'Rep.', 'Veces que sonó (en dj-palooza, más las que traía rekordbox)'],
        ['duration', 'Dur.'], ['ext', 'Formato'], ['analyzed', '', 'Estado del análisis']
    ];

    // Colores de tema (como etiquetas): el último es «sin color»
    const TRACK_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899', ''];

    async function setMeta(libId, fields) {
        try {
            const t = await api(`api/track/${encodeURIComponent(libId)}`, Object.assign({ _reanalyzeBass: false }, fields));
            const cur = state.byId.get(libId);
            if (cur) {
                Object.keys(fields).forEach(k => { if (k[0] !== '_') delete cur[k]; });
                Object.assign(cur, Object.fromEntries(Object.entries(t).filter(([k]) => ['rating', 'color', 'genre', 'album', 'year', 'label', 'comment'].includes(k))));
            }
            renderTable();
        } catch (e) { status(`No se pudo guardar: ${e.message}`, 'err'); }
    }

    function renderTable() {
        const thead = $('#lib-thead'), tbody = $('#lib-tbody');
        if (!thead) return;
        renderActions();
        $('#lib-f-compat').classList.toggle('active', state.filters.compat);
        thead.innerHTML = '<tr>' + COLS.map(([k, label, title]) =>
            `<th data-k="${k}" class="c-${k} ${state.sortKey === k ? (state.sortDir > 0 ? 'asc' : 'desc') : ''}" ${title ? `title="${esc(title)}"` : ''}>${label}</th>`).join('') + '</tr>';
        thead.querySelectorAll('th').forEach(th => th.addEventListener('click', () => {
            const k = th.dataset.k;
            if (state.sortKey === k) { if (state.sortDir > 0) state.sortDir = -1; else { state.sortKey = null; state.sortDir = 1; } }
            else { state.sortKey = k; state.sortDir = 1; }
            renderTable();
        }));

        const rows = filteredRows();
        state.visible = rows;
        const viol = new Map();
        if (state.lastResult && state.lastResult.violations) {
            state.lastResult.violations.forEach(v => viol.set(v.to, v.type));
        }
        const deckTracks = { A: window.getDeckTrack && window.getDeckTrack('A'), B: window.getDeckTrack && window.getDeckTrack('B') };
        const onDeck = r => ['A', 'B'].filter(id => {
            const tr = deckTracks[id];
            if (!tr) return false;
            if (r.set) return tr === r.set;
            return window.djDecks && window.djDecks.libIdFor(tr) === (r.lib && r.lib.id);
        });

        tbody.innerHTML = rows.map(r => {
            const v = r.set ? viol.get(r.set.id) : viol.get(r.lib && r.lib.id);
            const decks = onDeck(r);
            const cls = [state.selected.has(r.key) ? 'sel' : '', r.playable ? '' : 'noaudio', v ? 'viol' : '',
                decks.length ? 'ondeck' : ''].join(' ');
            const status = !r.lib ? '<i class="fa-solid fa-circle-exclamation" title="Sin archivo local"></i>'
                : r.lib.analysisError ? `<i class="fa-solid fa-triangle-exclamation" title="${esc(r.lib.analysisError)}"></i>`
                : r.lib.fromRekordbox ? '<i class="fa-solid fa-r rb-mark" title="BPM/grilla/tonalidad importados de rekordbox"></i>'
                : r.analyzed ? '<i class="fa-solid fa-check" title="Analizado"></i>' : '<i class="fa-solid fa-hourglass-half" title="Análisis pendiente"></i>';
            return `<tr data-key="${esc(r.key)}" class="${cls}" draggable="true" ${v ? `title="Transición con problema: ${v === 'bpm' ? 'salto de BPM' : 'dos Cimientos seguidos'}"` : ''}>
                <td class="c-compat"><span class="dot ${r.compat || ''}"></span></td>
                <td class="c-pos">${r.pos}</td>
                <td class="c-title">${r.lib ? `<button type="button" class="lib-pv-row${preview.id === r.lib.id ? ' on' : ''}" data-pv title="Preescuchar (auriculares)"><i class="fa-solid fa-${preview.id === r.lib.id ? 'stop' : 'play'}"></i></button>` : ''}${r.lib ? `<span class="lib-color${r.color ? '' : ' none'}" data-color style="${r.color ? `background:${esc(r.color)}` : ''}" title="Color del tema (clic para cambiar)"></span>` : ''}${decks.map(d => `<span class="deck-badge deck-${d.toLowerCase()}">${d}</span>`).join('')}${esc(r.title)}</td>
                <td class="c-artist">${esc(r.artist)}</td>
                <td class="c-genre" title="${esc([r.genre, r.album, r.year, r.label, r.comment].filter(Boolean).join(' · '))}">${esc(r.genre)}</td>
                <td class="c-bpm editable" data-edit="bpm" title="Shift+clic para corregir el BPM">${r.bpm ? (+r.bpm).toFixed(r.bpm % 1 ? 2 : 0) : ''}</td>
                <td class="c-camelot editable" data-edit="camelot" title="Shift+clic para corregir la tonalidad"><span class="cam cam-${(camelotOf(r) || {}).l || ''}">${esc(r.camelot)}</span></td>
                <td class="c-energy editable" data-edit="energy">${r.energy || ''}</td>
                <td class="c-layer editable" data-edit="layer"><span class="layer layer-${(r.layer || '').toLowerCase()}">${esc(r.layer || '—')}</span></td>
                <td class="c-rating">${r.lib ? [1, 2, 3, 4, 5].map(n => `<span class="star${n <= r.rating ? ' on' : ''}" data-star="${n}">★</span>`).join('') : ''}</td>
                <td class="c-plays" title="${r.lib ? esc(`${r.ownPlays} en dj-palooza${r.rbPlays ? ` + ${r.rbPlays} en rekordbox` : ''}${r.lastPlayed ? ` · última: ${fmtWhen(r.lastPlayed)}` : ''}`) : ''}">${r.plays || ''}</td>
                <td class="c-duration">${fmtDur(r.duration)}</td>
                <td class="c-ext">${esc((r.ext || '').toUpperCase())}</td>
                <td class="c-analyzed">${status}</td></tr>`;
        }).join('') || `<tr><td colspan="${COLS.length}" class="lib-empty">${state.tracks.length ? 'No hay temas que coincidan' : 'La biblioteca está vacía o el servidor no está actualizado. Reiniciá server.py.'}</td></tr>`;

        tbody.querySelectorAll('tr[data-key]').forEach(tr => {
            tr.addEventListener('click', e => {
                const row = state.visible.find(x => x.key === tr.dataset.key);
                if (e.target.closest('[data-pv]') && row && row.lib) {
                    if (preview.id === row.lib.id) stopPreview(); else startPreview(row.lib.id);
                    return;
                }
                const star = e.target.closest('[data-star]');
                if (star && row && row.lib) { const n = +star.dataset.star; setMeta(row.lib.id, { rating: n === row.rating ? null : n }); return; }
                if (e.target.closest('[data-color]') && row && row.lib) {
                    const i = TRACK_COLORS.indexOf(row.color);
                    setMeta(row.lib.id, { color: TRACK_COLORS[(i + 1) % TRACK_COLORS.length] });
                    return;
                }
                const cell = e.target.closest('[data-edit]');
                const manual = cell && (cell.dataset.edit === 'bpm' || cell.dataset.edit === 'camelot');
                if (cell && manual && e.shiftKey) { editCell(tr.dataset.key, cell.dataset.edit); return; }
                if (cell && !manual && state.selected.has(tr.dataset.key) && !e.shiftKey && !e.ctrlKey) { editCell(tr.dataset.key, cell.dataset.edit); return; }
                select(tr.dataset.key, e);
            });
            tr.addEventListener('dblclick', e => {
                if (e.target.closest('[data-edit]')) return;
                state.selected = new Set([tr.dataset.key]);
                loadSelectedTo(null);
            });
            tr.addEventListener('dragstart', e => {
                if (!state.selected.has(tr.dataset.key)) state.selected = new Set([tr.dataset.key]);
                e.dataTransfer.setData('text/plain', tr.dataset.key);
                e.dataTransfer.effectAllowed = 'copyMove';
                state.dragging = tr.dataset.key;
            });
            // Reordenar dentro de una playlist (con orden manual)
            tr.addEventListener('dragover', e => { if (canReorder()) { e.preventDefault(); tr.classList.add('drop-target'); } });
            tr.addEventListener('dragleave', () => tr.classList.remove('drop-target'));
            tr.addEventListener('drop', e => {
                tr.classList.remove('drop-target');
                if (!canReorder()) return;
                e.preventDefault();
                reorderTo(tr.dataset.key);
            });
        });
        renderStatusbar(rows);
        renderSidebarCounts();
    }

    function renderSidebarCounts() { /* los contadores se renderizan en renderSidebar */ }

    function renderStatusbar(rows) {
        const el = $('#lib-statusbar');
        if (!el) return;
        const ref = referenceTrack();
        let txt = `${rows.length} tema${rows.length === 1 ? '' : 's'}`;
        const total = rows.reduce((a, r) => a + (r.duration || 0), 0);
        if (total) txt += ` · ${Math.floor(total / 3600)}h ${String(Math.floor(total % 3600 / 60)).padStart(2, '0')}m`;
        if (ref) txt += ` · Referencia: ${ref.title} (${ref.bpm ? ref.bpm.toFixed(1) : '?'} BPM, ${(camelotOf(ref) || {}).txt || '?'})`;
        if (state.lastResult) {
            const r = state.lastResult;
            txt += r.exact ? ' · ✔ Set armado sin violaciones'
                : ` · ⚠ ${r.violations.length} transición${r.violations.length === 1 ? '' : 'es'} con problemas (marcadas en rojo)`;
        }
        el.innerHTML = esc(txt) + (state.flash ? ` <span class="lib-flash ${state.flash.kind}">${esc(state.flash.text)}</span>` : '');
    }

    function status(text, kind = 'ok') {
        state.flash = { text, kind };
        renderStatusbar(state.visible || []);
        clearTimeout(status.t);
        status.t = setTimeout(() => { state.flash = null; renderStatusbar(state.visible || []); }, 6000);
    }

    function renderAnalysisStatus() {
        const el = $('#lib-analysis-status');
        if (!el) return;
        const s = state.analysis;
        const pending = state.tracks.filter(t => !t.analyzed).length;
        if (s && s.running) {
            const cur = state.byId.get(s.current);
            el.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Analizando ${s.done + 1}/${s.total}<br><small>${esc(cur ? cur.title : '')}</small>`;
        } else {
            el.innerHTML = pending ? `${pending} tema${pending > 1 ? 's' : ''} sin analizar` : (state.tracks.length ? '<i class="fa-solid fa-check"></i> Todo analizado' : '');
        }
    }

    // -------------------------------------------------------------------------
    // Interacción
    // -------------------------------------------------------------------------
    function select(key, e) {
        const keys = (state.visible || []).map(r => r.key);
        if (e.shiftKey && state.lastClicked && keys.includes(state.lastClicked)) {
            const a = keys.indexOf(state.lastClicked), b = keys.indexOf(key);
            keys.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(k => state.selected.add(k));
        } else if (e.ctrlKey || e.metaKey) {
            state.selected.has(key) ? state.selected.delete(key) : state.selected.add(key);
            state.lastClicked = key;
        } else {
            state.selected = new Set([key]);
            state.lastClicked = key;
        }
        renderTable();
    }

    function selectedRows() {
        return (state.visible || []).filter(r => state.selected.has(r.key));
    }
    function selectedLibIds() {
        return selectedRows().map(r => r.lib && r.lib.id).filter(Boolean);
    }
    function dragIds() {
        if (!state.dragging) return [];
        if (!state.selected.has(state.dragging)) state.selected = new Set([state.dragging]);
        return selectedLibIds();
    }
    const canReorder = () => state.view.type === 'playlist' && !state.sortKey && !state.search && !Object.values(state.filters).some(Boolean);

    async function reorderTo(targetKey) {
        const pl = state.playlists.find(p => p.id === state.view.id);
        if (!pl) return;
        const rows = state.visible;
        const moving = rows.filter(r => state.selected.has(r.key));
        const rest = rows.filter(r => !state.selected.has(r.key));
        let idx = rest.findIndex(r => r.key === targetKey);
        if (idx < 0) idx = rest.length;
        const order = [...rest.slice(0, idx), ...moving, ...rest.slice(idx)].map(r => r.lib.id);
        await savePlaylist(pl, order);
        state.selected.clear();
    }

    async function savePlaylist(pl, trackIds) {
        const saved = await api('api/playlists', { id: pl.id, name: pl.name, kind: pl.kind, trackIds });
        Object.assign(pl, saved);
        render();
    }

    async function addToPlaylist(pid, ids) {
        const pl = state.playlists.find(p => p.id === pid);
        if (!pl || !ids.length) return;
        await savePlaylist(pl, pl.trackIds.concat(ids));
        status(`${ids.length} tema${ids.length > 1 ? 's' : ''} agregado${ids.length > 1 ? 's' : ''} a "${pl.name}"`);
    }

    async function editCell(key, field) {
        const row = (state.visible || []).find(r => r.key === key);
        if (!row) return;
        let value;
        if (field === 'bpm' || field === 'camelot') return editManual(row, field);
        if (field === 'layer') {
            const cur = LAYERS.indexOf(row.layer || '');
            value = LAYERS[(cur + 1) % LAYERS.length];
        } else {
            value = ((parseInt(row.energy) || 0) % 5) + 1;
        }
        if (row.set) {
            // Vista setlist: se edita el tema del show (guardar con GUARDAR CSV)
            row.set[field] = value || (field === 'layer' ? 'Textura' : 3);
            if (app().refreshSetlist) app().refreshSetlist();
        }
        if (row.lib) {
            try {
                const t = await api(`api/track/${encodeURIComponent(row.lib.id)}`, { [field]: value });
                Object.assign(row.lib, t);
            } catch (e) { status(`No se pudo guardar: ${e.message}`, 'err'); }
        }
        renderTable();
    }

    // Corrección manual de BPM (p. ej. mitad/doble) o tonalidad
    async function editManual(row, field) {
        if (!row.lib) { status('Solo se pueden corregir temas de la biblioteca', 'warn'); return; }
        let patch;
        if (field === 'bpm') {
            const v = prompt(`BPM de "${row.title}" (vacío = volver al analizado):`, row.bpm ? (+row.bpm).toFixed(2) : '');
            if (v === null) return;
            const n = parseFloat(String(v).replace(',', '.'));
            if (v.trim() && !(n >= 40 && n <= 250)) { status('BPM inválido', 'err'); return; }
            patch = { bpm: v.trim() ? Math.round(n * 100) / 100 : null };
        } else {
            const v = prompt(`Tonalidad Camelot de "${row.title}" (ej. 8A, 3B; vacío = volver a la analizada):`, row.camelot || '');
            if (v === null) return;
            const c = v.trim().toUpperCase();
            if (c && !CAMELOT_NAMES[c]) { status('Tonalidad inválida: usá formato Camelot (1A a 12B)', 'err'); return; }
            patch = { camelot: c || null, key: c ? CAMELOT_NAMES[c] : null };
        }
        try {
            const t = await api(`api/track/${encodeURIComponent(row.lib.id)}`, patch);
            Object.assign(row.lib, t);
            if (window.djDecks) window.djDecks.invalidate(row.lib.id);
            status('Corrección guardada');
        } catch (e) { status(`No se pudo guardar: ${e.message}`, 'err'); }
        renderTable();
    }

    function loadSelectedTo(deckId) {
        const r = selectedRows()[0];
        if (!r) return;
        if (!r.playable) { status('Ese tema no tiene archivo de audio local', 'err'); return; }
        const res = r.set
            ? (app().loadSetlistIndexTo ? app().loadSetlistIndexTo(r.pos - 1, deckId) : { ok: false, msg: 'app.js no actualizado' })
            : (app().loadLibraryTrack ? app().loadLibraryTrack(r.lib, deckId) : { ok: false, msg: 'app.js no actualizado' });
        status(res.msg || (res.ok ? 'Cargado' : 'No se pudo cargar'), res.ok ? 'ok' : 'err');
        renderTable();
    }

    function trackPayload(r, i) {
        return {
            id: r.set ? r.set.id : r.lib.id,
            title: r.title, bpm: r.bpm, layer: r.layer || '', energy: parseInt(r.energy) || 3,
            camelot: r.camelot, originalIndex: i
        };
    }

    async function action(act) {
        const v = state.view;
        const pl = v.type === 'playlist' ? state.playlists.find(p => p.id === v.id) : null;
        try {
            if (act === 'deckA' || act === 'deckB') return loadSelectedTo(act === 'deckA' ? 'A' : 'B');
            if (act === 'next' || act === 'append') {
                const rows = selectedRows().filter(r => r.lib);
                (act === 'next' ? rows.slice().reverse() : rows).forEach(r => app().addToSetlist(r.lib, act));
                status(`${rows.length} tema${rows.length > 1 ? 's' : ''} ${act === 'next' ? 'insertado(s) como siguiente' : 'agregado(s) al setlist'}`);
                return render();
            }
            if (act === 'reanalyze') {
                const ids = selectedLibIds();
                state.analysis = await api('api/analyze', { ids, force: true });
                ids.forEach(id => { const t = state.byId.get(id); if (t) t.analyzed = false; });
                pollAnalysis();
                return render();
            }
            if (act === 'remove' && pl) {
                const keep = state.visible.filter(r => !state.selected.has(r.key)).map(r => r.lib.id);
                state.selected.clear();
                return savePlaylist(pl, keep);
            }
            if (act === 'rename' && pl) {
                const name = prompt('Nuevo nombre:', pl.name);
                if (name) { pl.name = name; await savePlaylist(pl, pl.trackIds); await loadPlaylists(); }
                return;
            }
            if (act === 'delete' && pl) {
                if (!confirm(`¿Borrar "${pl.name}"? Los temas no se borran de la colección.`)) return;
                await api('api/playlists/delete', { id: pl.id });
                state.view = { type: 'collection' };
                await loadPlaylists();
                return render();
            }
            if (act === 'toSetlist' && pl) {
                if (!confirm(`¿Reemplazar el setlist del show por "${pl.name}" (${pl.trackIds.length} temas)?\nAcordate de GUARDAR CSV si querés conservarlo.`)) return;
                const tracks = pl.trackIds.map(id => state.byId.get(id)).filter(Boolean);
                app().replaceSetlist(tracks);
                state.view = { type: 'setlist' };
                return render();
            }
            if (act === 'build' && pl) {
                const rows = state.visible.length === pl.trackIds.length ? state.visible : rowsForView();
                const tracks = rows.map(trackPayload);
                const keepFirst = $('#lib-keep-first').checked, keepLast = $('#lib-keep-last').checked;
                status('Armando el set…');
                const res = await api('api/build_set', {
                    tracks, firstId: keepFirst && tracks[0] ? tracks[0].id : null,
                    lastId: keepLast && tracks.length ? tracks[tracks.length - 1].id : null,
                    maxBpmJump: parseFloat($('#lib-max-jump').value) || 3
                });
                state.lastResult = res;
                state.sortKey = null;
                await savePlaylist(pl, res.order);
                status(res.exact ? 'Set armado respetando todas las reglas' : 'No hay orden perfecto: se minimizaron las violaciones', res.exact ? 'ok' : 'warn');
                return;
            }
            if (act === 'buildRest') {
                const st = app().state();
                const sl = app().getSetlist();
                const rows = rowsForView();
                const anchor = rows[st.activeTrackIndex];
                const rest = rows.slice(st.activeTrackIndex + 1);
                if (rest.length < 2) { status('No quedan temas suficientes para reordenar', 'warn'); return; }
                const tracks = [anchor, ...rest].map(trackPayload);
                status('Reordenando lo que falta del set…');
                const res = await api('api/build_set', {
                    tracks, firstId: tracks[0].id, maxBpmJump: parseFloat($('#lib-max-jump').value) || 3
                });
                state.lastResult = res;
                state.sortKey = null;
                app().reorderRemaining(res.order.slice(1));
                status(res.exact ? `Quedan ${sl.length - st.activeTrackIndex - 1} temas reordenados sin violaciones` : 'Reordenado con el menor número posible de violaciones', res.exact ? 'ok' : 'warn');
                return render();
            }
            if (act === 'applyAnalysis') {
                const n = app().applyAnalysisToSetlist();
                status(`${n} tema${n === 1 ? '' : 's'} actualizado${n === 1 ? '' : 's'} con BPM y tonalidad del análisis. Usá GUARDAR CSV para conservarlo.`);
                return render();
            }
            if (act === 'saveSet') {
                const name = prompt('Nombre del set:', `Set ${new Date().toLocaleDateString('es-AR')}`);
                if (!name) return;
                const ids = rowsForView().map(r => r.lib && r.lib.id).filter(Boolean);
                const saved = await api('api/playlists', { name, kind: 'set', trackIds: ids });
                await loadPlaylists();
                status(`Set "${saved.name}" guardado con ${ids.length} temas`);
                return;
            }
        } catch (e) {
            status(e.message, 'err');
        }
    }

    // Importa el XML oficial de rekordbox con las opciones elegidas
    async function rekordboxImport(file) {
        const modal = document.createElement('div');
        modal.className = 'lib-modal';
        modal.innerHTML = `
            <div class="lib-modal-card">
                <h3><i class="fa-solid fa-file-import"></i> Importar desde rekordbox</h3>
                <p>${esc(file.name)} · ${(file.size / 1048576).toFixed(1)} MB. Se enlazan por ruta o nombre de archivo con tu biblioteca.</p>
                <label><input type="checkbox" data-o="grid" checked> BPM y beatgrid (reemplaza al análisis propio, se puede revertir)</label>
                <label><input type="checkbox" data-o="key" checked> Tonalidad</label>
                <label><input type="checkbox" data-o="cues" checked> Hot cues (solo en temas sin hot cues propios)</label>
                <label><input type="checkbox" data-o="cuesOverwrite"> …y reemplazar los hot cues que ya tengo</label>
                <label><input type="checkbox" data-o="meta" checked> Datos del tema: álbum, género, año, sello, comentario, estrellas, color (sin pisar los tuyos)</label>
                <label><input type="checkbox" data-o="playlists" checked> Playlists (como "rekordbox / nombre")</label>
                <p class="lib-modal-note">Además se guarda todo lo del XML (también los temas que todavía no están en tu biblioteca), para que no se pierda aunque desinstales rekordbox.</p>
                <div class="lib-modal-actions">
                    <button type="button" class="mx-btn" data-x="cancel">Cancelar</button>
                    <button type="button" class="mx-btn lib-build" data-x="ok">Importar</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
        const choice = await new Promise(res => modal.addEventListener('click', e => {
            const b = e.target.closest('[data-x]');
            if (b) res(b.dataset.x);
        }));
        const options = {};
        modal.querySelectorAll('[data-o]').forEach(i => { options[i.dataset.o] = i.checked; });
        modal.remove();
        if (choice !== 'ok') return;
        try {
            status('Importando XML de rekordbox…');
            const xml = await file.text();
            const r = await api('api/rekordbox/import', { xml, options });
            await loadLibrary();
            await loadPlaylists();
            ['A', 'B'].forEach(id => window.djDecks && window.djDecks.D[id].libId && window.djDecks.invalidate(window.djDecks.D[id].libId));
            let msg = `rekordbox: ${r.matched} temas enlazados · ${r.grid} grillas · ${r.key} tonalidades · ${r.cues} hot cues · ${r.meta || 0} con datos · ${r.playlists} playlists · ${r.stored} guardados`;
            if (r.unmatchedCount) msg += ` · ${r.unmatchedCount} todavía no están en la biblioteca`;
            loadRbStatus();
            status(msg, r.unmatchedCount ? 'warn' : 'ok');
            if (r.unmatchedCount) console.info('Temas de rekordbox sin enlazar:', r.unmatched);
        } catch (e) { status(`No se pudo importar: ${e.message}`, 'err'); }
    }

    // -------------------------------------------------------------------------
    // Preescucha (sin cargar en un deck)
    // -------------------------------------------------------------------------
    const preview = { id: null };
    const clampPv = v => Math.min(1, Math.max(0, v));
    const decksPlaying = () => !!(window.djDecks && (window.djDecks.isPlaying('A') || window.djDecks.isPlaying('B')));

    function startPreview(libId) {
        const t = state.byId.get(libId);
        const eng = app().ensureAudioEngine ? app().ensureAudioEngine() : null;
        const el = $('#lib-preview');
        if (!t || !el || !eng || !eng.previewAttach || !eng.previewAttach(el)) { status('La preescucha necesita el motor de audio', 'err'); return; }
        if (eng.previewRoute() === 'master' && decksPlaying()) {
            status('Con la salida Estéreo la preescucha saldría por los parlantes: pará los decks, o en la CONSOLA elegí salida «split» o una placa de 4 canales', 'warn');
            return;
        }
        preview.id = libId;
        // Arranca en la parte del medio (donde ya está el tema), sin que se escuche el principio
        const start = (t.duration || 0) * 0.3;
        el.preload = 'auto';
        el.src = `media/${encodeURIComponent(libId)}${start ? `#t=${start.toFixed(1)}` : ''}`;
        const fix = () => {
            el.removeEventListener('loadedmetadata', fix);
            if (preview.id !== libId) return;
            if (!start && el.duration) el.currentTime = el.duration * 0.3;
            else if (start && el.currentTime < start - 1) el.currentTime = start;
        };
        el.addEventListener('loadedmetadata', fix);
        el.play().catch(() => { });
        $('#lib-pv-title').textContent = `${t.title}${t.artist ? ' — ' + t.artist : ''}`;
        $('#lib-pv-box').classList.add('on');
        renderTable();
    }

    function stopPreview(msg) {
        const el = $('#lib-preview');
        if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
        preview.id = null;
        const box = $('#lib-pv-box');
        if (box) box.classList.remove('on');
        if ($('#lib-pv-title')) $('#lib-pv-title').textContent = 'Preescucha';
        if ($('#lib-pv-time')) $('#lib-pv-time').textContent = '';
        if ($('#lib-pv-pos')) $('#lib-pv-pos').style.width = '0';
        if (msg) status(msg, 'warn');
        renderTable();
    }

    function previewTick() {
        if (!preview.id) return;
        const el = $('#lib-preview');
        const eng = window.djEngine;
        // Con salida estéreo, si arranca un deck se corta (no puede salir por los parlantes)
        if (eng && eng.previewRoute && eng.previewRoute() === 'master' && decksPlaying()) { stopPreview('Preescucha cortada: arrancó un deck y la salida es Estéreo'); return; }
        if (el.ended) { stopPreview(); return; }
        if (el.duration) {
            $('#lib-pv-pos').style.width = `${(el.currentTime / el.duration) * 100}%`;
            $('#lib-pv-time').textContent = `${fmtDur(el.currentTime) || '0:00'} / ${fmtDur(el.duration)}`;
        }
    }

    async function rescan() {
        try {
            status('Buscando temas…');
            const r = await api('api/library/scan', { analyze: true });
            await loadLibrary();
            status(`${r.total} temas · ${r.added} nuevos · ${r.missing} faltantes${r.rekordbox && r.rekordbox.applied ? ` · ${r.rekordbox.applied} con datos de rekordbox` : ''}`);
            loadRbStatus();
            pollAnalysis();
        } catch (e) { status(`No se pudo escanear: ${e.message}`, 'err'); }
    }

    window.djLibrary = {
        get: id => state.byId.get(id),
        all: () => state.tracks,
        reload: loadLibrary,
        open: () => setOpen(true),
        toggle: () => setOpen(!state.open),
        isOpen: () => state.open,
        refresh: () => { if (state.open) render(); },
        // Un deck avisa que un tema sonó: se actualizan las veces y el historial
        notePlayed(libId, r) {
            const t = state.byId.get(libId);
            if (t && r) { t.plays = r.plays; t.lastPlayed = r.lastPlayed; }
            if (state.historyLoaded) loadHistory(); else if (state.open) render();
        },
        harmonicDistance, camelotOf,
        preview: id => startPreview(id), stopPreview: () => stopPreview(), previewing: () => preview.id
    };

    document.addEventListener('DOMContentLoaded', () => {
        build();
        loadLibrary();
        loadPlaylists();
        pollAnalysis();
    });
})();
