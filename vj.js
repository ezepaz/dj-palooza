// =============================================================================
// DJ PALOOZA — Proyección VJ (pantalla completa)
// -----------------------------------------------------------------------------
// Visuales para el público, hechas con la música real: espectro del master,
// pulso en cada beat del grid analizado, color de la sección del tema (intro,
// groove, subida, drop...), cuenta regresiva a la próxima sección y el título.
// Solo dibuja mientras la proyección está abierta (tecla V, ESC para salir).
// =============================================================================

(function () {
    'use strict';

    const engine = window.djEngine;
    const D = () => window.djDecks;
    const app = () => window.djApp || {};
    const SECTION_RGB = { INTRO: [148, 163, 184], GROOVE: [34, 197, 94], BREAK: [59, 130, 246], SUBIDA: [245, 158, 11], DROP: [239, 68, 68], OUTRO: [148, 163, 184] };
    const DECK_RGB = { A: [236, 72, 153], B: [6, 182, 212] };
    const SECTION_NAMES = { INTRO: 'INTRO', GROOVE: 'GROOVE', BREAK: 'BREAK', SUBIDA: 'SUBIDA', DROP: 'DROP', OUTRO: 'FINAL' };

    let stage = null, canvas = null, ctx = null, open = false, raf = 0;
    const spec = new Float32Array(64);
    const smooth = new Float32Array(64);
    let stars = [];
    let color = [168, 85, 247];
    let lastBeat = -1, kick = 0;

    function build() {
        stage = document.createElement('div');
        stage.id = 'vj-stage';
        stage.innerHTML = `<canvas id="vj-canvas"></canvas>
            <button type="button" class="vj-close" id="vj-close" title="Salir de la proyección (ESC)"><i class="fa-solid fa-xmark"></i> SALIR</button>`;
        document.body.appendChild(stage);
        canvas = stage.querySelector('#vj-canvas');
        ctx = canvas.getContext('2d');
        stage.querySelector('#vj-close').addEventListener('click', () => toggle(false));
        let hideT = 0;
        stage.addEventListener('mousemove', () => {
            stage.classList.add('show-ui');
            clearTimeout(hideT);
            hideT = setTimeout(() => stage.classList.remove('show-ui'), 1800);
        });
        stage.addEventListener('dblclick', () => toggle(false));
        const btn = document.getElementById('btn-vj-mode');
        if (btn) btn.addEventListener('click', () => toggle(true));
        document.addEventListener('keydown', e => {
            if (e.target.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === 'Escape' && open) { toggle(false); e.preventDefault(); }
            else if ((e.key === 'v' || e.key === 'V') && !document.body.classList.contains('library-open')) { toggle(); e.preventDefault(); }
        });
        window.addEventListener('resize', resize);
    }

    function toggle(on) {
        open = on === undefined ? !open : !!on;
        document.body.classList.toggle('vj-mode-active', open);
        if (open) {
            resize();
            if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(draw);
        } else {
            cancelAnimationFrame(raf);
            if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
        }
    }

    function resize() {
        if (!canvas) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(window.innerWidth * dpr);
        canvas.height = Math.round(window.innerHeight * dpr);
        stars = [];
        for (let i = 0; i < 160; i++) stars.push(newStar(true));
    }
    function newStar(anyDepth) {
        return { x: (Math.random() - 0.5) * 2, y: (Math.random() - 0.5) * 2, z: anyDepth ? Math.random() : 1 };
    }

    // Lo que está sonando: deck al aire, sección actual y la próxima
    function snapshot() {
        const d = D();
        const st = app().state ? app().state() : null;
        if (!d || !st) return null;
        let id = st.activeDeck;
        const pilot = window.djPilot;
        if (pilot && pilot.focus && pilot.focus()) id = pilot.focus();
        const track = d.D[id].track;
        const playing = d.isPlaying(id);
        const t = d.pos(id);
        const bi = d.hasTrack(id) ? d.barInfo(id) : { bar: 1, beat: 0, frac: 0, beats: 0 };
        const g = d.hasTrack(id) ? d.deckGrid(id) : { bar: 2, beat: 0.5 };
        let sec = null, next = null;
        const libId = d.libIdFor(track);
        const b = libId && window.djBass ? window.djBass.cached(libId) : null;
        const secs = b && b.data ? b.data.sections : null;
        if (secs) {
            for (let i = 0; i < secs.length; i++) {
                if (t >= secs[i][0] && t < secs[i][1]) { sec = secs[i]; next = secs[i + 1] || null; break; }
            }
        }
        const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
        return { id, track, playing, t, bi, g, sec, next, lib };
    }

    function draw(now) {
        raf = requestAnimationFrame(draw);
        if (!open || !ctx) return;
        const W = canvas.width, H = canvas.height, cx = W / 2, cy = H * 0.44;
        const s = snapshot();
        const playing = !!(s && s.playing);

        // Espectro real del master
        let bass = 0, mids = 0;
        if (engine.ready) {
            engine.getSpectrum(spec);
            for (let i = 0; i < 64; i++) smooth[i] = smooth[i] * 0.6 + spec[i] * 0.4;
            for (let i = 0; i < 6; i++) bass += smooth[i] / 6;
            for (let i = 6; i < 30; i++) mids += smooth[i] / 24;
        }

        // Pulso del beat (del grid, no adivinado)
        let pulse = 0;
        if (playing) {
            pulse = Math.pow(1 - s.bi.frac, 3);
            const beatIdx = Math.floor(s.bi.beats);
            if (beatIdx !== lastBeat) { lastBeat = beatIdx; kick = s.bi.beat === 0 ? 1 : 0.6; }
        }
        kick *= 0.9;

        // Color: el de la sección; si no hay análisis, el del deck
        const target = s && s.sec ? (SECTION_RGB[s.sec[2]] || color) : (s ? DECK_RGB[s.id] : color);
        color = color.map((c, i) => c + (target[i] - c) * 0.04);
        const rgb = color.map(Math.round).join(',');
        const drop = s && s.sec && s.sec[2] === 'DROP';

        // Fondo
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = `rgba(4,4,8,${playing ? 0.32 : 0.6})`;
        ctx.fillRect(0, 0, W, H);
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
        glow.addColorStop(0, `rgba(${rgb},${0.10 + 0.22 * kick + 0.2 * bass})`);
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, W, H);

        // Estrellas (velocidad según el tempo y el golpe)
        ctx.globalCompositeOperation = 'lighter';
        const bpm = s && s.g && s.g.beat ? 60 / s.g.beat : 120;
        const speed = (playing ? 0.004 + 0.02 * kick + (drop ? 0.012 : 0) : 0.0008) * (bpm / 120);
        const R = Math.min(W, H);
        for (const st of stars) {
            st.z -= speed;
            if (st.z <= 0.02) Object.assign(st, newStar(false));
            const k = 0.5 / st.z;
            const x = cx + st.x * k * R * 0.5, y = cy + st.y * k * R * 0.5;
            if (x < 0 || x > W || y < 0 || y > H) { Object.assign(st, newStar(false)); continue; }
            const size = Math.max(0.6, (1 - st.z) * 3.2) * (W / 1600 + 0.4);
            ctx.fillStyle = `rgba(${rgb},${0.35 + (1 - st.z) * 0.6})`;
            ctx.fillRect(x, y, size, size);
        }

        // Anillo de espectro
        const base = R * (0.16 + 0.05 * pulse + 0.07 * bass);
        ctx.lineWidth = Math.max(2, R * 0.004);
        for (let i = 0; i < 64; i++) {
            const a = (i / 64) * Math.PI * 2 - Math.PI / 2;
            const len = R * (0.02 + smooth[i] * 0.22);
            const x0 = cx + Math.cos(a) * base, y0 = cy + Math.sin(a) * base;
            const x1 = cx + Math.cos(a) * (base + len), y1 = cy + Math.sin(a) * (base + len);
            ctx.strokeStyle = `rgba(${rgb},${0.35 + smooth[i] * 0.65})`;
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
            // espejo
            const x2 = cx - Math.cos(a) * base, y2 = cy + Math.sin(a) * base;
            const x3 = cx - Math.cos(a) * (base + len), y3 = cy + Math.sin(a) * (base + len);
            ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x3, y3); ctx.stroke();
        }
        // Círculo central que late
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath();
        ctx.arc(cx, cy, base * 0.92, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb},${0.08 + 0.25 * kick})`;
        ctx.fill();
        ctx.lineWidth = Math.max(2, R * 0.006);
        ctx.strokeStyle = `rgba(255,255,255,${0.15 + 0.5 * pulse})`;
        ctx.stroke();

        // Beats del compás
        if (playing) {
            for (let i = 0; i < 4; i++) {
                const on = i === s.bi.beat;
                ctx.beginPath();
                ctx.arc(cx + (i - 1.5) * R * 0.045, cy, R * (on ? 0.012 : 0.007), 0, Math.PI * 2);
                ctx.fillStyle = on ? '#fff' : 'rgba(255,255,255,0.3)';
                ctx.fill();
            }
        }

        // Textos
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        if (s && s.track) {
            const title = s.track.title || '';
            ctx.font = `800 ${Math.round(R * 0.07)}px Montserrat, sans-serif`;
            ctx.fillStyle = '#fff';
            ctx.shadowColor = `rgba(${rgb},0.9)`;
            ctx.shadowBlur = R * 0.03;
            ctx.fillText(fit(title, W * 0.9), cx, H * 0.80);
            ctx.shadowBlur = 0;
            ctx.font = `600 ${Math.round(R * 0.032)}px Montserrat, sans-serif`;
            ctx.fillStyle = `rgba(${rgb},1)`;
            ctx.fillText(fit((s.track.artist || '').toUpperCase(), W * 0.9), cx, H * 0.80 + R * 0.055);
            // Sección y cuenta regresiva
            ctx.font = `700 ${Math.round(R * 0.028)}px "JetBrains Mono", monospace`;
            let line = '';
            if (s.sec) line = SECTION_NAMES[s.sec[2]] || s.sec[2];
            if (s.next && playing) {
                const bars = Math.max(0, Math.ceil((s.next[0] - s.t) / s.g.bar - 1e-3));
                if (bars <= 8) line += `  →  ${SECTION_NAMES[s.next[2]] || s.next[2]} EN ${bars}`;
            }
            if (line) { ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillText(line, cx, H * 0.12); }
            // Clímax del show
            if (/animals/i.test(title) && playing) {
                ctx.font = `900 ${Math.round(R * 0.05)}px Montserrat, sans-serif`;
                ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * pulse})`;
                ctx.fillText('¡EXPLOSIÓN!', cx, H * 0.2);
            }
        } else {
            ctx.font = `800 ${Math.round(R * 0.06)}px Montserrat, sans-serif`;
            ctx.fillStyle = 'rgba(255,255,255,0.7)';
            ctx.fillText('DJ PALOOZA', cx, H * 0.8);
        }
        // Marco que destella en los drops
        if (drop && playing) {
            ctx.lineWidth = R * 0.012 * (0.4 + kick);
            ctx.strokeStyle = `rgba(${rgb},${0.3 + 0.6 * kick})`;
            ctx.strokeRect(0, 0, W, H);
        }
    }

    function fit(text, maxW) {
        if (ctx.measureText(text).width <= maxW) return text;
        let t = text;
        while (t.length > 4 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
        return t + '…';
    }

    window.djVj = { toggle, isOpen: () => open };
    document.addEventListener('DOMContentLoaded', build);
})();
