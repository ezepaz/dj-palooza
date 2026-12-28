// =============================================================================
// DJ PALOOZA — Looper sin cortes (AudioWorklet)
// -----------------------------------------------------------------------------
// Va entre el <audio> del deck y el resto del canal. Graba continuamente lo que
// suena en un buffer circular y, cuando se arma un loop, lo repite con precisión
// de muestra (sin el hueco que deja saltar con currentTime). Al salir del loop
// vuelve al audio del reproductor con un fundido corto.
//
// Siempre entrega 4 canales: [L, R, bajo L, bajo R]
//   archivo de stems (4 canales): [L-bajo, R-bajo, bajo, bajo] tal cual
//   estéreo: [L, R, 0, 0] · mono: [M, M, 0, 0]
// Los cuadros (frames) son absolutos del AudioContext (currentFrame).
// =============================================================================

const WRAP_XF = 192;    // fundido en cada vuelta del loop (~4 ms)
const EXIT_XF = 512;    // fundido al salir del loop (~11 ms)
const TAIL = 4096;      // se sigue grabando un poco después del punto de loop

class DjLooper extends AudioWorkletProcessor {
    constructor(options) {
        super();
        const o = (options && options.processorOptions) || {};
        this.R = Math.max(sampleRate * 4, Math.floor((o.seconds || 72) * sampleRate));
        this.ring = [0, 1, 2, 3].map(() => new Float32Array(this.R));
        this.loop = null;          // { from, len, at }
        this.exit = null;          // { at, base } salida en curso
        this.freezeAt = Infinity;  // a partir de este cuadro no se graba
        this.resumeAt = 0;         // hasta este cuadro no se graba (después de salir)
        this.zero = new Float32Array(128);
        this.port.onmessage = e => this.onMessage(e.data || {});
    }

    onMessage(m) {
        const now = currentFrame;
        if (m.type === 'loop') {
            // Loop: desde el cuadro `at` se repite el contenido grabado [from, from + len)
            this.loop = { from: m.from, len: Math.max(256, m.len), at: m.at };
            this.exit = null;
            this.freezeAt = m.at + TAIL;
        } else if (m.type === 'exit' || m.type === 'stop') {
            if (!this.loop) return;
            const at = Math.max(now, m.type === 'stop' ? now : m.at);
            if (at < this.loop.at) {
                // Todavía no había empezado: se cancela sin fundido
                this.loop = null;
                this.freezeAt = Infinity;
                return;
            }
            // Contenido del loop que suena en `at`, siguiendo de corrido (sin volver al inicio).
            // Justo en una vuelta se sigue por la cola grabada: es la continuación natural
            // del final del loop, la misma que trae el reproductor al salir en el borde.
            const k = (at - this.loop.at) % this.loop.len;
            this.exit = { at, base: k < WRAP_XF ? this.loop.at + k : this.loop.from + k };
            this.resumeAt = at + EXIT_XF;
        } else if (m.type === 'reset') {
            this.loop = null;
            this.exit = null;
            this.freezeAt = Infinity;
            this.resumeAt = 0;
        }
    }

    process(inputs, outputs) {
        const out = outputs[0];
        if (!out || out.length < 4) return true;
        const inp = inputs[0] || [];
        const n = inp.length;
        const z = this.zero;
        const i0 = n > 0 ? inp[0] : z;
        const i1 = n > 1 ? inp[1] : i0;
        const i2 = n === 4 ? inp[2] : z;
        const i3 = n === 4 ? inp[3] : z;
        const ins = [i0, i1, i2, i3];
        const R = this.R, ring = this.ring;
        const frames = out[0].length;
        const f0 = currentFrame;

        for (let i = 0; i < frames; i++) {
            const f = f0 + i;
            const ri = f % R;
            // Grabación continua (congelada mientras dura el loop)
            if (f < this.freezeAt && f >= this.resumeAt) {
                ring[0][ri] = i0[i]; ring[1][ri] = i1[i]; ring[2][ri] = i2[i]; ring[3][ri] = i3[i];
            }
            const L = this.loop;
            if (!L || f < L.at) {
                out[0][i] = i0[i]; out[1][i] = i1[i]; out[2][i] = i2[i]; out[3][i] = i3[i];
                continue;
            }
            const X = this.exit;
            if (X && f >= X.at) {
                const e = f - X.at;
                if (e >= EXIT_XF) {
                    // Terminó la salida: vuelve el reproductor y se reanuda la grabación
                    this.loop = null;
                    this.exit = null;
                    this.freezeAt = Infinity;
                    out[0][i] = i0[i]; out[1][i] = i1[i]; out[2][i] = i2[i]; out[3][i] = i3[i];
                    continue;
                }
                const a = (e / EXIT_XF) * Math.PI / 2;
                const gIn = Math.sin(a), gLoop = Math.cos(a);
                const src = X.base + e;
                const ok = src < L.at + TAIL;   // fuera de lo grabado solo queda el reproductor
                const si = ((src % R) + R) % R;
                for (let c = 0; c < 4; c++) {
                    out[c][i] = ins[c][i] * (ok ? gIn : 1) + (ok ? ring[c][si] * gLoop : 0);
                }
                continue;
            }
            const k = (f - L.at) % L.len;
            const si = ((L.from + k) % R + R) % R;
            if (k < WRAP_XF) {
                // Vuelta del loop: fundido entre lo que seguía (cola grabada) y el inicio
                const a = (k / WRAP_XF) * Math.PI / 2;
                const gNew = Math.sin(a), gOld = Math.cos(a);
                const ci = (L.at + k) % R;
                const first = f - L.at < L.len;   // primera vuelta: la "cola" es el audio en vivo
                for (let c = 0; c < 4; c++) {
                    const cont = first ? ins[c][i] : ring[c][ci];
                    out[c][i] = ring[c][si] * gNew + cont * gOld;
                }
            } else {
                out[0][i] = ring[0][si]; out[1][i] = ring[1][si]; out[2][i] = ring[2][si]; out[3][i] = ring[3][si];
            }
        }
        return true;
    }
}

registerProcessor('dj-looper', DjLooper);

// =============================================================================
// ROLL de los efectos de beat (va dentro del efecto del deck, después del filtro).
// Graba siempre lo último que sonó (~4,5 s) y, cuando se pide, repite con precisión
// de muestra el pedazo [from, from + len) desde el cuadro `at`. Solo entrega el
// pedazo (el directo lo maneja el motor con sus ganancias): en silencio si no hay ROLL.
// =============================================================================
const ROLL_XF = 192;    // fundido en cada vuelta (~4 ms)

class DjRoll extends AudioWorkletProcessor {
    constructor(options) {
        super();
        const o = (options && options.processorOptions) || {};
        this.R = Math.floor((o.seconds || 4.5) * sampleRate);
        this.ring = [new Float32Array(this.R), new Float32Array(this.R)];
        this.loop = null;          // { from, len, at, end }
        this.freezeAt = Infinity;  // a partir de este cuadro no se graba (mientras dura el ROLL)
        this.port.onmessage = e => {
            const m = e.data || {};
            if (m.type === 'roll') {
                this.loop = { from: m.from, len: Math.max(256, m.len), at: m.at, end: Infinity };
                this.freezeAt = m.at + ROLL_XF;    // la continuación justo después del borde también queda
            } else if (m.type === 'stop' && this.loop) {
                if (m.at <= this.loop.at) { this.loop = null; this.freezeAt = Infinity; }
                else this.loop.end = Math.max(currentFrame, m.at);
            }
        };
    }

    process(inputs, outputs) {
        const out = outputs[0];
        if (!out || !out.length) return true;
        const inp = inputs[0] || [];
        const i0 = inp.length ? inp[0] : null, i1 = inp.length > 1 ? inp[1] : i0;
        const o0 = out[0], o1 = out.length > 1 ? out[1] : null;
        const R = this.R, ring = this.ring, frames = o0.length, f0 = currentFrame;
        for (let i = 0; i < frames; i++) {
            const f = f0 + i, ri = f % R;
            if (f < this.freezeAt) { ring[0][ri] = i0 ? i0[i] : 0; ring[1][ri] = i1 ? i1[i] : 0; }
            const L = this.loop;
            let a = 0, b = 0;
            if (L && f >= L.end) { this.loop = null; this.freezeAt = Infinity; }
            else if (L && f >= L.at) {
                const k = (f - L.at) % L.len;
                const si = ((L.from + k) % R + R) % R;
                if (k < ROLL_XF && f - L.at >= L.len) {
                    // Vuelta: fundido entre lo que seguía (grabado justo después del borde) y el inicio
                    const x = (k / ROLL_XF) * Math.PI / 2, gN = Math.sin(x), gO = Math.cos(x);
                    const ci = (L.at + k) % R;
                    a = ring[0][si] * gN + ring[0][ci] * gO;
                    b = ring[1][si] * gN + ring[1][ci] * gO;
                } else { a = ring[0][si]; b = ring[1][si]; }
            }
            o0[i] = a;
            if (o1) o1[i] = b;
        }
        return true;
    }
}

registerProcessor('dj-roll', DjRoll);
