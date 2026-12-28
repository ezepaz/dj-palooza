// =============================================================================
// DJ PALOOZA — MIDI Learn
// Cualquier control registrado (perilla, fader, botón) se puede asignar a un
// control físico: activar LEARN, hacer clic en el control de pantalla y mover
// la perilla/fader o apretar el botón del controlador.
// Las asignaciones se guardan en el navegador y tienen prioridad sobre el
// mapeo fijo del DDJ-WeGO que ya tenía dj-palooza.
// =============================================================================

(function () {
    'use strict';

    const STORE_KEY = 'dj_palooza_midi_map';
    const targets = {};        // id -> { label, type: 'abs'|'button', set(v01), press() }
    let map = load();          // "tipo:canal:nro" -> id
    let learning = false;
    let selected = null;       // id esperando mensaje MIDI
    const lastValue = {};      // para detectar codificadores relativos

    function load() {
        try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch (e) { return {}; }
    }
    function save() { localStorage.setItem(STORE_KEY, JSON.stringify(map)); }

    function register(id, def) { targets[id] = def; }

    function keyOf(status, data1) {
        const type = status & 0xF0;
        const ch = status & 0x0F;
        // Note On / Note Off comparten la asignación
        const kind = (type === 0x90 || type === 0x80) ? 'note' : type === 0xB0 ? 'cc' : null;
        return kind ? `${kind}:${ch}:${data1}` : null;
    }

    function describe(key) {
        const [kind, ch, n] = key.split(':');
        return `${kind === 'note' ? 'Nota' : 'CC'} ${n} · canal ${+ch + 1}`;
    }

    function setLearning(on) {
        learning = on;
        selected = null;
        document.body.classList.toggle('midi-learning', on);
        document.querySelectorAll('.midi-selected-target').forEach(el => el.classList.remove('midi-selected-target'));
        const btn = document.getElementById('btn-midi-learn');
        if (btn) btn.classList.toggle('active', on);
        status(on ? 'MIDI LEARN: hacé clic en un control y después movelo en el controlador' : '');
    }

    function status(text) {
        const el = document.getElementById('midi-learn-status');
        if (el) el.textContent = text;
    }

    // Clic en un control mientras LEARN está activo
    document.addEventListener('pointerdown', e => {
        if (!learning) return;
        const el = e.target.closest('[data-midi-id]');
        if (!el) return;
        e.preventDefault();
        e.stopPropagation();
        document.querySelectorAll('.midi-selected-target').forEach(x => x.classList.remove('midi-selected-target'));
        el.classList.add('midi-selected-target');
        selected = el.dataset.midiId;
        const t = targets[selected];
        status(`Esperando el controlador para: ${t ? t.label : selected}`);
    }, true);
    document.addEventListener('click', e => {
        if (learning && e.target.closest('[data-midi-id]')) { e.preventDefault(); e.stopPropagation(); }
    }, true);

    // Devuelve true si el mensaje fue consumido (aprendido o asignado)
    function handle(data) {
        if (!data || data.length < 3) return false;
        const [st, d1, d2] = data;
        const key = keyOf(st, d1);
        if (!key) return false;
        const isNoteOn = (st & 0xF0) === 0x90 && d2 > 0;

        if (learning && selected) {
            // Para botones esperamos la pulsación (no la liberación)
            if ((st & 0xF0) === 0x80 || ((st & 0xF0) === 0x90 && d2 === 0)) return true;
            Object.keys(map).forEach(k => { if (map[k] === selected) delete map[k]; });
            map[key] = selected;
            save();
            const t = targets[selected];
            status(`Asignado: ${t ? t.label : selected} ← ${describe(key)}`);
            document.querySelectorAll('.midi-selected-target').forEach(x => x.classList.remove('midi-selected-target'));
            selected = null;
            return true;
        }
        if (learning) return true; // en LEARN no se disparan acciones

        const id = map[key];
        if (!id) return false;
        const t = targets[id];
        if (!t) return true;
        if (t.type === 'button') {
            if (isNoteOn || ((st & 0xF0) === 0xB0 && d2 > 0)) t.press();
            else if (t.release) t.release(); // botones que se mantienen (CUE)
            return true;
        }
        if ((st & 0xF0) === 0x90 || (st & 0xF0) === 0x80) {
            // Nota asignada a un control continuo: alterna mínimo/máximo
            if (isNoteOn) {
                lastValue[key] = lastValue[key] === 1 ? 0 : 1;
                t.set(lastValue[key]);
            }
            return true;
        }
        t.set(d2 / 127);
        return true;
    }

    function clearAll() {
        if (!confirm('¿Borrar todas las asignaciones MIDI aprendidas?')) return;
        map = {};
        save();
        status('Asignaciones MIDI borradas');
    }

    function list() {
        return Object.entries(map).map(([k, id]) => ({ midi: describe(k), id, label: targets[id] ? targets[id].label : id }));
    }

    window.djMidi = { register, handle, setLearning, isLearning: () => learning, clearAll, list, targets };
})();
