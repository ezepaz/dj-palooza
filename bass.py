"""
DJ PALOOZA — Bajo: separación y transcripción para improvisar encima.

Por cada tema:
1. Separa la línea de bajo de la mezcla sin redes neuronales: HPSS en la banda
   grave (lo sostenido y afinado es bajo, lo percusivo y de banda ancha es el
   bombo) más una máscara guiada por la altura detectada (pYIN). El bombo queda
   en la mezcla.
2. Guarda un archivo de 4 canales (OGG Vorbis): 1-2 = tema sin bajo,
   3-4 = bajo solo. Sumados reconstruyen el original, así que el deck puede
   quitar o aislar el bajo al instante y sin cortes.
3. Transcribe el bajo a notas (semicorcheas sobre el beatgrid), estima los
   acordes de cada compás y las secciones del tema (intro, groove, break,
   subida, drop, outro) y busca el riff principal de cada sección.

Los tiempos se guardan en segundos: si después se corrige el beatgrid, las
notas siguen en su lugar.
"""
import json
import os
import time

import numpy as np

BASS_VERSION = 1
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STEMS_DIR = os.path.join(BASE_DIR, "cache", "stems")

NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLAT_NAMES = {'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb'}
CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]
MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11]
MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10]

DOWN = 16                 # factor de submuestreo para trabajar la banda grave
LOW_NFFT, LOW_HOP = 512, 64
BAND_FULL, BAND_ZERO = 220.0, 420.0   # la máscara de bajo cae a cero entre estas frecuencias
STEP_DIV = 4              # semicorcheas


def stems_path(tid):
    return os.path.join(STEMS_DIR, f"{tid}.ogg")


def key_from_camelot(camelot):
    """'8A' -> (9, 'minor'), '8B' -> (0, 'major'). None si no se entiende."""
    if not camelot:
        return None
    c = str(camelot).strip().upper()
    if c in CAMELOT_MINOR:
        return CAMELOT_MINOR.index(c), "minor"
    if c in CAMELOT_MAJOR:
        return CAMELOT_MAJOR.index(c), "major"
    return None


def scale_pcs(root, mode):
    steps = MINOR_SCALE if mode == "minor" else MAJOR_SCALE
    return [(root + s) % 12 for s in steps]


# =============================================================================
# Audio
# =============================================================================
def decode_stereo(path):
    import av
    with av.open(path) as container:
        stream = container.streams.audio[0]
        sr = stream.codec_context.sample_rate or 44100
        if sr not in (44100, 48000):
            sr = 44100
        resampler = av.AudioResampler(format="fltp", layout="stereo", rate=sr)
        chunks = []
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().T)
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().T)
    if not chunks:
        raise ValueError("El archivo no tiene audio decodificable")
    return np.ascontiguousarray(np.concatenate(chunks), dtype=np.float32), sr


def separate(x, sr):
    """Devuelve el bajo (mono, a sr) y la altura detectada sobre la banda grave."""
    import librosa
    from scipy.ndimage import median_filter
    from scipy.signal import resample_poly

    mid = x.mean(axis=1)
    srl = sr / DOWN
    lo = resample_poly(mid, 1, DOWN).astype(np.float32)
    S = librosa.stft(lo, n_fft=LOW_NFFT, hop_length=LOW_HOP, window="hann")
    freqs = librosa.fft_frequencies(sr=srl, n_fft=LOW_NFFT)
    nb = int(np.searchsorted(freqs, BAND_ZERO + 40)) + 1
    mag = np.abs(S[:nb])

    # HPSS: mediana en el tiempo (sostenido) contra mediana en frecuencia (golpe)
    kt = int(round(0.42 * srl / LOW_HOP)) | 1
    harm = median_filter(mag, size=(1, kt), mode="nearest")
    perc = median_filter(mag, size=(17, 1), mode="nearest")
    mask_h = harm ** 2 / (harm ** 2 + perc ** 2 + 1e-12)
    band = np.clip((BAND_ZERO - freqs[:nb]) / (BAND_ZERO - BAND_FULL), 0, 1)[:, None]
    mask = np.zeros(S.shape, np.float32)
    mask[:nb] = mask_h * band
    first = librosa.istft(S * mask, hop_length=LOW_HOP, window="hann", length=len(lo)).astype(np.float32)

    # Altura del bajo sobre la primera separación (ya casi sin bombo)
    f0, voiced, vprob = librosa.pyin(first, fmin=30.0, fmax=330.0, sr=srl, frame_length=256,
                                     hop_length=LOW_HOP, n_thresholds=50, resolution=0.2,
                                     max_transition_rate=60, center=True)

    # Máscara guiada: los armónicos de la nota detectada son bajo aunque sean cortos
    guide = np.zeros((nb, S.shape[1]), np.float32)
    binw = freqs[1]
    nfr = min(len(f0), S.shape[1])
    frames = np.nonzero(voiced[:nfr] & (vprob[:nfr] >= 0.35))[0]
    for h in range(1, 8):
        fb = h * f0[frames] / binw
        ok = fb < nb - 1
        fbo, fro = fb[ok], frames[ok]
        center = np.round(fbo).astype(int)
        for d in (-1, 0, 1):
            j = np.clip(center + d, 0, nb - 1)
            w = np.clip(1.0 - np.abs(j - fbo) / 1.5, 0, 1).astype(np.float32)
            np.maximum.at(guide, (j, fro), w)
    guide = np.maximum(guide, np.roll(guide, 1, axis=1))
    mask[:nb] = np.maximum(mask[:nb], guide * band * 0.95)
    bass_lo = librosa.istft(S * mask, hop_length=LOW_HOP, window="hann", length=len(lo)).astype(np.float32)

    bass = resample_poly(bass_lo, DOWN, 1).astype(np.float32)[: len(mid)]
    if len(bass) < len(mid):
        bass = np.pad(bass, (0, len(mid) - len(bass)))
    return bass, bass_lo, srl, f0, voiced, vprob


def write_stems(x, bass, sr, out_path):
    """Escribe [L-bajo, R-bajo, bajo, bajo] en OGG Vorbis. Devuelve la ganancia a compensar."""
    import soundfile as sf
    peak = 0.0
    block = 1 << 18
    for i in range(0, len(bass), block):
        b = bass[i:i + block]
        seg = x[i:i + block]
        peak = max(peak, float(np.abs(seg - b[:, None]).max()), float(np.abs(b).max()))
    scale = min(1.0, 0.97 / peak) if peak > 0 else 1.0
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + ".tmp.ogg"
    write_block = 65536  # libsndfile se cae con bloques Vorbis muy grandes
    with sf.SoundFile(tmp, "w", samplerate=sr, channels=4, format="OGG", subtype="VORBIS",
                      compression_level=0.22) as f:
        for i in range(0, len(bass), write_block):
            b = bass[i:i + write_block]
            out = np.empty((len(b), 4), np.float32)
            out[:, 0:2] = x[i:i + write_block] - b[:, None]
            out[:, 2] = b
            out[:, 3] = b
            out *= scale
            f.write(out)
    os.replace(tmp, out_path)
    return round(1.0 / scale, 5)


# =============================================================================
# Transcripción
# =============================================================================
def _tuning(f0, voiced):
    import librosa
    if not voiced.any():
        return 0.0
    m = librosa.hz_to_midi(f0[voiced])
    dev = m - np.round(m)
    return float(np.angle(np.mean(np.exp(2j * np.pi * dev))) / (2 * np.pi))


def transcribe(f0, voiced, vprob, bass_lo, srl, bpm, offset, camelot):
    """Notas del bajo cuantizadas a semicorcheas: [inicio s, midi, duración s, velocidad]."""
    import librosa
    hop = LOW_HOP
    tuning = _tuning(f0, voiced)
    midi = np.full(len(f0), np.nan, np.float32)
    ok = voiced & np.isfinite(f0)
    midi[ok] = librosa.hz_to_midi(f0[ok]) - tuning
    rms = librosa.feature.rms(y=bass_lo, frame_length=256, hop_length=hop, center=True)[0]
    onset = librosa.onset.onset_strength(y=bass_lo, sr=srl, hop_length=hop, n_fft=256, n_mels=24, fmax=500)
    n = min(len(midi), len(rms), len(onset))
    midi, rms, onset, vp = midi[:n], rms[:n], onset[:n], vprob[:n]
    ft = np.arange(n) * hop / srl
    duration = len(bass_lo) / srl

    step = 60.0 / bpm / STEP_DIV
    k0 = int(np.ceil(-offset / step))
    k1 = int((duration - offset) / step)
    steps = []
    for k in range(k0, k1):
        t = offset + k * step
        i0, i1 = np.searchsorted(ft, [t, t + step])
        if i1 <= i0:
            steps.append(None)
            continue
        # el centro del paso es más confiable que los bordes (transiciones entre notas)
        c0 = np.searchsorted(ft, t + 0.2 * step)
        c1 = max(c0 + 1, np.searchsorted(ft, t + 0.9 * step))
        seg = midi[c0:c1]
        seg = seg[np.isfinite(seg)]
        energy = float(np.sqrt(np.mean(rms[i0:i1] ** 2)))
        vr = float(np.mean(np.isfinite(midi[i0:i1])))
        steps.append({
            "k": k, "t": t, "raw": float(np.median(seg)) if len(seg) else None,
            "vr": vr, "e": energy, "on": float(onset[i0:i1].max()),
        })

    energies = np.array([s["e"] for s in steps if s])
    if not len(energies) or energies.max() <= 0:
        return {"notes": [], "tuning": round(tuning, 3)}
    e_thr = 0.18 * np.percentile(energies[energies > 0], 90)
    on_thr = np.percentile(np.array([s["on"] for s in steps if s]), 70)

    notes = []  # [k_inicio, pasos, lista de alturas crudas, energía máx]
    cur = None
    for s in steps:
        if not s or s["raw"] is None or s["vr"] < 0.35 or s["e"] < e_thr:
            cur = None
            continue
        p = int(round(s["raw"]))
        if cur and abs(int(round(np.median(cur[2]))) - p) == 0 and s["on"] < on_thr and s["k"] == cur[0] + cur[1]:
            cur[1] += 1
            cur[2].append(s["raw"])
            cur[3] = max(cur[3], s["e"])
        else:
            cur = [s["k"], 1, [s["raw"]], s["e"]]
            notes.append(cur)

    key = key_from_camelot(camelot)
    pcs = set(scale_pcs(*key)) if key else None
    pitches = []
    for k, length, raws, e in notes:
        raw = float(np.median(raws))
        p = int(round(raw))
        if pcs is not None and p % 12 not in pcs:
            # nota fuera de escala: si es corta o dudosa, va a la vecina de la escala más cercana
            if length <= 2 or abs(raw - p) > 0.25:
                cands = [q for q in (p - 1, p + 1) if q % 12 in pcs]
                if cands:
                    p = min(cands, key=lambda q: abs(q - raw))
        pitches.append(p)
    # saltos de octava aislados (errores típicos del detector)
    for i in range(1, len(pitches) - 1):
        a, b, c = pitches[i - 1], pitches[i], pitches[i + 1]
        if abs(a - c) <= 2 and notes[i][1] <= 2:
            if abs(b - 12 - a) <= 2:
                pitches[i] = b - 12
            elif abs(b + 12 - a) <= 2:
                pitches[i] = b + 12
    e_max = max(n[3] for n in notes) if notes else 1.0
    out = []
    for (k, length, _raws, e), p in zip(notes, pitches):
        vel = int(np.clip(30 + 97 * (e / e_max) ** 0.6, 1, 127))
        out.append([round(offset + k * step, 3), int(p), round(length * step, 3), vel])
    return {"notes": out, "tuning": round(tuning, 3)}


# =============================================================================
# Acordes por compás
# =============================================================================
def _triads(root, mode):
    """Acordes diatónicos (triadas) de la tonalidad + V mayor en menor."""
    pcs = scale_pcs(root, mode)
    chords = []
    for i, r in enumerate(pcs):
        third = (pcs[(i + 2) % 7] - r) % 12
        fifth = (pcs[(i + 4) % 7] - r) % 12
        if fifth != 7:
            continue  # sin disminuidos: confunden más de lo que ayudan para improvisar
        chords.append((r, "m" if third == 3 else ""))
    if mode == "minor":
        chords.append(((root + 7) % 12, ""))
    return list(dict.fromkeys(chords))


def chords_by_bar(y, sr, notes, bpm, offset, camelot, duration):
    import librosa
    key = key_from_camelot(camelot)
    bar = 240.0 / bpm
    first = int(np.floor(-offset / bar))
    n_bars = int((duration - offset) / bar)
    if key is None or n_bars < 1:
        return []
    hop = 2048
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop, bins_per_octave=36, n_octaves=6)
    ct = np.arange(chroma.shape[1]) * hop / sr
    cands = _triads(*key)
    templates = []
    for r, q in cands:
        t = np.zeros(12)
        t[r] = 1.0
        t[(r + (3 if q == "m" else 4)) % 12] = 0.8
        t[(r + 7) % 12] = 0.8
        templates.append(t / np.linalg.norm(t))
    templates = np.array(templates)

    scores = []
    bars = list(range(first, n_bars + 1))
    for b in bars:
        t0, t1 = offset + b * bar, offset + (b + 1) * bar
        i0, i1 = np.searchsorted(ct, [t0, t1])
        c = chroma[:, i0:i1].mean(axis=1) if i1 > i0 else np.zeros(12)
        c = c / (np.linalg.norm(c) + 1e-9)
        bass_w = np.zeros(12)
        for start, p, dur, vel in notes:
            if start + dur <= t0 or start >= t1:
                continue
            overlap = min(start + dur, t1) - max(start, t0)
            onbeat = 1.4 if abs(((start - offset) / (bar / 4)) % 1) < 0.1 else 1.0
            bass_w[p % 12] += overlap * vel * onbeat
        if bass_w.sum() > 0:
            bass_w /= bass_w.max()
        sc = templates @ c + 0.45 * np.array([bass_w[r] for r, _ in cands])
        has_signal = c.sum() > 0 or bass_w.sum() > 0
        scores.append(sc if has_signal else np.full(len(cands), np.nan))

    # Suavizado: los acordes suelen durar varios compases (Viterbi)
    S = np.array(scores)
    valid = ~np.isnan(S).any(axis=1)
    if not valid.any():
        return []
    S[~valid] = 0
    nc = len(cands)
    stay, move = 0.0, -0.22
    dp = S[0].copy()
    back = np.zeros((len(S), nc), int)
    for i in range(1, len(S)):
        trans = dp[:, None] + np.where(np.eye(nc, dtype=bool), stay, move)
        back[i] = trans.argmax(axis=0)
        dp = trans.max(axis=0) + S[i]
    path = [int(dp.argmax())]
    for i in range(len(S) - 1, 0, -1):
        path.append(back[i][path[-1]])
    path.reverse()

    out = []
    for b, ci, ok in zip(bars, path, valid):
        if not ok:
            continue
        r, q = cands[ci]
        name = NAMES[r] + q
        t0 = round(offset + b * bar, 3)
        t1 = round(offset + (b + 1) * bar, 3)
        if out and out[-1][2] == name and abs(out[-1][1] - t0) < 1e-3:
            out[-1][1] = t1
        else:
            out.append([t0, t1, name])
    return out


# =============================================================================
# Secciones y riffs
# =============================================================================
def sections_of(y, sr, bass_lo, srl, bpm, offset, duration):
    bar = 240.0 / bpm
    first = max(0, int(np.ceil(-offset / bar)))
    n_bars = int((duration - offset) / bar)
    if n_bars < 8:
        return []

    def bar_rms(sig, rate, b):
        i0 = int(max(0, (offset + b * bar) * rate))
        i1 = int(max(i0 + 1, (offset + (b + 1) * bar) * rate))
        seg = sig[i0:i1]
        return float(np.sqrt(np.mean(seg ** 2))) if len(seg) else 0.0

    bars = list(range(first, n_bars))
    full = np.array([bar_rms(y, sr, b) for b in bars])
    bass = np.array([bar_rms(bass_lo, srl, b) for b in bars])
    full_db = 20 * np.log10(full + 1e-6)
    bass_rel = bass / (np.percentile(bass, 90) + 1e-9)

    # Bloques de 8 compases contados desde el compás 1
    blocks = []
    b = first
    while b < n_bars:
        b_end = min(n_bars, (b // 8 + 1) * 8)
        idx = [i for i, x in enumerate(bars) if b <= x < b_end]
        if idx:
            blocks.append([b, b_end, float(np.median(full_db[idx])), float(np.median(bass_rel[idx]))])
        b = b_end
    top = max(bl[2] for bl in blocks)
    labels = []
    for bl in blocks:
        loud, has_bass = bl[2] >= top - 3.0, bl[3] >= 0.35
        if loud and has_bass:
            labels.append("DROP")
        elif has_bass:
            labels.append("GROOVE")
        else:
            labels.append("BREAK")
    # intro / outro: lo que no es fuerte al principio y al final
    i = 0
    while i < len(labels) and labels[i] != "DROP" and i < len(labels) // 3:
        labels[i] = "INTRO"
        i += 1
    j = len(labels) - 1
    while j > i and labels[j] != "DROP" and j > 2 * len(labels) // 3:
        labels[j] = "OUTRO"
        j -= 1
    # subida: el bloque sin bajo justo antes de un drop
    for k in range(1, len(labels)):
        if labels[k] == "DROP" and labels[k - 1] == "BREAK":
            labels[k - 1] = "SUBIDA"
    out = []
    for bl, lab in zip(blocks, labels):
        t0 = round(offset + bl[0] * bar, 3)
        t1 = round(offset + bl[1] * bar, 3)
        if out and out[-1][2] == lab:
            out[-1][1] = t1
        else:
            out.append([t0, t1, lab])
    return out


def riffs_of(notes, sections, bpm, offset):
    """Patrón de 1 o 2 compases que más se repite (con tolerancia) en cada sección con bajo."""
    step = 60.0 / bpm / STEP_DIV
    out = []
    for t0, t1, label in sections:
        sec = [n for n in notes if t0 <= n[0] < t1]
        if len(sec) < 4:
            continue
        bar_steps = {}
        for n in sec:
            k = int(round((n[0] - offset) / step))
            bar_i, pos = divmod(k, 16)
            bar_steps.setdefault(bar_i, []).append((pos, n[1], max(1, int(round(n[2] / step)))))
        first_bar = int(np.ceil((t0 - offset) / (step * 16) - 1e-6))
        last_bar = int(np.floor((t1 - offset) / (step * 16) + 1e-6))
        bars = list(range(first_bar, last_bar))
        if len(bars) < 2:
            continue

        def grid(b_list):
            # símbolo por semicorchea: altura al atacar, -2 sostenida, -1 silencio
            g = []
            for b in b_list:
                row = [-1] * 16
                for pos, m, ln in bar_steps.get(b, []):
                    if 0 <= pos < 16:
                        row[pos] = m
                        for q in range(pos + 1, min(16, pos + ln)):
                            row[q] = -2
                g.extend(row)
            return np.array(g)

        best = None
        for span in (1, 2):
            cands = [bars[i:i + span] for i in range(0, len(bars) - span + 1, span)]
            cands = [c for c in cands if any(bar_steps.get(b) for b in c)]
            if len(cands) < 2:
                continue
            grids = np.array([grid(c) for c in cands])
            sim = (grids[:, None, :] == grids[None, :, :]).mean(axis=2)
            support = (sim >= 0.8).sum(axis=1)
            i = int(support.argmax())
            coverage = support[i] * span / len(bars)
            if coverage >= 0.3 and (best is None or coverage > best[2] + 0.15):
                pat = []
                for j, b in enumerate(cands[i]):
                    pat.extend([p + 16 * j, m, ln] for p, m, ln in bar_steps.get(b, []))
                best = (span, pat, coverage)
        if best:
            out.append({"start": t0, "end": t1, "label": label, "bars": best[0],
                        "coverage": round(float(best[2]), 2), "steps": best[1]})
    return out


# =============================================================================
# Todo junto
# =============================================================================
def analyze(path, tid, bpm, offset, camelot, want_stems=True):
    import librosa
    t0 = time.time()
    x, sr = decode_stereo(path)
    duration = len(x) / sr
    bass, bass_lo, srl, f0, voiced, vprob = separate(x, sr)
    stems = None
    if want_stems:
        gain = write_stems(x, bass, sr, stems_path(tid))
        stems = {"gain": gain, "sr": sr, "channels": 4}
    del bass
    trans = transcribe(f0, voiced, vprob, bass_lo, srl, bpm, offset, camelot)
    y = librosa.resample(x.mean(axis=1), orig_sr=sr, target_sr=22050)
    del x
    chords = chords_by_bar(y, 22050, trans["notes"], bpm, offset, camelot, duration)
    sections = sections_of(y, 22050, bass_lo, srl, bpm, offset, duration)
    riffs = riffs_of(trans["notes"], sections, bpm, offset)
    return {
        "version": BASS_VERSION,
        "bpm": bpm,
        "gridOffset": offset,
        "camelot": camelot,
        "tuning": trans["tuning"],
        "notes": trans["notes"],
        "chords": chords,
        "sections": sections,
        "riffs": riffs,
        "stems": stems,
        "seconds": round(time.time() - t0, 1),
    }


if __name__ == "__main__":
    import sys
    res = analyze(sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4]), sys.argv[5],
                  want_stems=len(sys.argv) < 7)
    print(json.dumps({k: v for k, v in res.items() if k != "notes"}, ensure_ascii=False)[:3000])
    print("notas:", len(res["notes"]))
