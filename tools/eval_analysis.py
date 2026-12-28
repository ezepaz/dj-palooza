"""
DJ PALOOZA — Banco de pruebas del análisis (librosa) contra rekordbox, con caché de rasgos.

    python tools/eval_analysis.py export-recordbox.xml --cache CARPETA [--lib] [--folder Pen-Juampi]
                                  [--limit 150] [--extract-only] [--variants actual,otra]

1) Extrae una sola vez por tema (a la caché, archivos .npz) lo que el análisis necesita del audio:
   envolvente de ataques, golpes de bombo, energía grave, cromas.
2) Corre las decisiones (grilla, contratiempo, el 1 del compás, tonalidad) con la versión actual y
   con variantes en prueba, y las compara con la grilla y la tonalidad que rekordbox dejó en el XML.

No toca la base ni la app. Es pesado para la CPU: no lo corras mientras tocás ni durante las
pruebas en Chrome (que miden tiempos).
"""
import argparse
import os
import statistics
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
for v in ('OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'NUMBA_NUM_THREADS'):
    os.environ.setdefault(v, '1')

import numpy as np  # noqa: E402

import library  # noqa: E402
import rekordbox_xml  # noqa: E402

SR, HOP = library.SR, library.ONSET_HOP
FEATURES_VERSION = 1


# =============================================================================
# Verdad de referencia (rekordbox)
# =============================================================================
def references(xml_path, lib_only, folder):
    with open(xml_path, encoding='utf-8') as f:
        tracks, _ = rekordbox_xml.parse(f.read())
    lib_paths = set()
    if lib_only:
        lib_paths = {os.path.normcase(library.get_path(t['id']) or '') for t in library.list_tracks()}
    seen, out = set(), []
    for t in tracks.values():
        p = t.get('path')
        if not p or rekordbox_xml.is_factory(p) or not os.path.isfile(p):
            continue
        k = os.path.normcase(p)
        if k in seen or (lib_only and k not in lib_paths) or (folder and folder.lower() not in k):
            continue
        seen.add(k)
        tempo = t.get('tempo') or []
        steady = bool(tempo) and max(x['bpm'] for x in tempo) - min(x['bpm'] for x in tempo) < 0.05
        bpm = (tempo[0]['bpm'] if tempo else None) or t.get('bpm')
        out.append({
            'path': p, 'name': os.path.basename(p), 'bpm': bpm, 'steady': steady,
            'offset': rekordbox_xml.grid_offset(tempo, bpm) if tempo else None,
            'camelot': rekordbox_xml.to_camelot(t.get('tonality')),
        })
    return out


# =============================================================================
# Rasgos (caché)
# =============================================================================
def cache_file(cache, path):
    import hashlib
    st = os.stat(path)
    h = hashlib.sha1(f'{os.path.normcase(path)}|{st.st_size}|{int(st.st_mtime)}|{FEATURES_VERSION}'.encode()).hexdigest()[:16]
    return os.path.join(cache, h + '.npz')


def extract(path):
    import librosa
    from scipy.signal import butter, sosfilt
    y = library.decode_mono(path, SR)
    duration = len(y) / SR
    low, mid, _high = library._band_signals(y, SR)
    env, _ = library._onset_env(y, SR)
    kick = library.kick_onsets(y, SR)
    # Envolvente de ataques solo del bombo (para elegir la fase)
    sub = sosfilt(butter(4, 150, 'lowpass', fs=SR, output='sos'), y).astype(np.float32)
    env_low = librosa.onset.onset_strength(y=sub, sr=SR, hop_length=HOP, n_mels=32, fmax=400)
    env_low = env_low / (np.max(env_low) or 1.0)
    chroma = library.key_chroma(y, SR)
    # Croma de la zona del bajo (C1 a B3), del centro del tema
    max_len = SR * 240
    yc = y[(len(y) - max_len) // 2:(len(y) - max_len) // 2 + max_len] if len(y) > max_len else y
    bass_chroma = librosa.feature.chroma_cqt(y=yc, sr=SR, hop_length=2048, fmin=librosa.note_to_hz('C1'), n_octaves=3)
    return dict(
        duration=np.float32(duration), env=env.astype(np.float32), env_low=env_low.astype(np.float32),
        kick=np.asarray(kick, dtype=np.float32),
        lr=library._frame_rms(low, HOP).astype(np.float32), rms=library._frame_rms(low + mid, HOP).astype(np.float32),
        chroma=chroma.astype(np.float32), bass_chroma=bass_chroma.astype(np.float32),
    )


def load_features(cache, ref, extract_missing=True):
    f = cache_file(cache, ref['path'])
    if os.path.isfile(f):
        with np.load(f) as z:
            return {k: z[k] for k in z.files}
    if not extract_missing:
        return None
    feats = extract(ref['path'])
    tmp = f + '.tmp.npz'
    np.savez_compressed(tmp, **feats)
    os.replace(tmp, f)
    return feats


# =============================================================================
# Variantes del análisis (decisiones sobre los rasgos)
# =============================================================================
def env_times(env):
    return np.arange(len(env)) * HOP / SR


def v_actual(F):
    """Lo que hace hoy la app (ANALYSIS_VERSION = 1)."""
    d = float(F['duration'])
    bpm, phase = library.grid_from_env(F['env'], env_times(F['env']), SR, d)
    phase = library.offbeat_from_onsets(bpm, phase, F['kick'])
    off = library.downbeat_from_rms(bpm, phase, F['lr'], SR, d, F['rms'], SR / HOP)
    _, cam, _ = library.key_from_chroma(F['chroma'])
    return {'bpm': bpm, 'offset': off, 'camelot': cam}


VARIANTS = {'actual': v_actual}


def variant(fn):
    VARIANTS[fn.__name__[2:]] = fn
    return fn


# =============================================================================
# Comparación
# =============================================================================
def wrap(x, period):
    return (x + period / 2) % period - period / 2


def bpm_rel(ours, ref):
    if not ours or not ref:
        return 'sin dato'
    if abs(ours - ref) <= 0.05:
        return 'igual'
    if abs(ours - ref) <= 0.5:
        return 'cerca'
    for f, name in ((2, 'doble'), (0.5, 'mitad'), (1.5, '3/2'), (2 / 3, '2/3')):
        if abs(ours - ref * f) <= 0.1 * f:
            return name
    return 'otro'


def key_rel(ours, ref):
    try:
        a, b = (int(ours[:-1]), ours[-1]), (int(ref[:-1]), ref[-1])
    except (TypeError, ValueError, IndexError):
        return 'sin dato'
    if a == b:
        return 'igual'
    if a[0] == b[0]:
        return 'relativa'
    if a[1] == b[1] and (a[0] - b[0]) % 12 in (1, 11):
        return 'vecina'
    return 'otra'


def compare(res, ref):
    out = {'bpm': bpm_rel(res['bpm'], ref['bpm']), 'key': key_rel(res['camelot'], ref['camelot'])}
    if out['bpm'] in ('igual', 'cerca') and ref['steady'] and ref['offset'] is not None:
        beat = 60.0 / ref['bpm']
        e = wrap(res['offset'] - ref['offset'], beat)
        out['phase_ms'] = e * 1000
        out['half'] = abs(e) > beat / 4
        if not out['half']:
            shift = wrap(res['offset'] - ref['offset'], 4 * beat)
            out['downbeat'] = int(round(shift / beat)) % 4
    return out


def summary(name, rows):
    n = len(rows)
    pct = lambda k: f'{k} ({100 * k / max(1, n):.0f} %)'
    bpm_eq = sum(r['bpm'] in ('igual', 'cerca') for r in rows)
    ph = [r for r in rows if 'phase_ms' in r]
    half = sum(r['half'] for r in ph)
    near = [abs(r['phase_ms']) for r in ph if not r['half']]
    db = [r for r in ph if 'downbeat' in r]
    db_ok = sum(r['downbeat'] == 0 for r in db)
    keys = [r['key'] for r in rows if r['key'] != 'sin dato']
    k_eq = sum(k == 'igual' for k in keys)
    k_close = sum(k in ('igual', 'relativa', 'vecina') for k in keys)
    print(f'\n== {name}  ({n} temas)')
    print(f'   BPM igual o casi:      {pct(bpm_eq)}')
    if ph:
        print(f'   grilla medio beat mal: {half} de {len(ph)} ({100 * half / len(ph):.0f} %)'
              f' · fase mediana {statistics.median(near) if near else 0:.1f} ms · ≤ 10 ms: {sum(x <= 10 for x in near)}')
    if db:
        print(f'   el 1 bien:             {db_ok} de {len(db)} ({100 * db_ok / len(db):.0f} %)')
    if keys:
        print(f'   tonalidad igual:       {k_eq} de {len(keys)} ({100 * k_eq / len(keys):.0f} %)'
              f' · igual/relativa/vecina {100 * k_close / len(keys):.0f} %')
    return {'n': n, 'bpm': bpm_eq, 'half': half, 'ph': len(ph), 'db_ok': db_ok, 'db': len(db), 'key': k_eq, 'keys': len(keys)}


def main():
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('xml')
    ap.add_argument('--cache', required=True)
    ap.add_argument('--lib', action='store_true', help='solo los temas que están en la biblioteca')
    ap.add_argument('--folder', help='solo rutas que contengan este texto')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--extract-only', action='store_true')
    ap.add_argument('--no-extract', action='store_true', help='usar solo lo que ya está en la caché')
    ap.add_argument('--variants', default='actual')
    ap.add_argument('--show', type=int, default=0, help='mostrar los N peores temas de la primera variante')
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    library._lower_thread_priority()

    refs = references(args.xml, args.lib, args.folder)
    if args.limit:
        refs = refs[:args.limit]
    print(f'{len(refs)} temas con archivo y datos de rekordbox')
    feats = []
    t0 = time.time()
    for i, r in enumerate(refs):
        try:
            F = load_features(args.cache, r, not args.no_extract)
        except Exception as e:
            print(f'  ! {r["name"]}: {e}')
            continue
        if F is None:
            continue
        feats.append((r, F))
        if (i + 1) % 10 == 0:
            print(f'  {i + 1}/{len(refs)} · {time.time() - t0:.0f} s', flush=True)
    if args.extract_only:
        return
    for name in args.variants.split(','):
        fn = VARIANTS[name]
        rows = []
        for r, F in feats:
            try:
                c = compare(fn(F), r)
            except Exception as e:
                print(f'  ! {name} {r["name"]}: {e}')
                continue
            c['name'] = r['name']
            rows.append(c)
        summary(name, rows)
        if args.show and name == args.variants.split(',')[0]:
            bad = [x for x in rows if x.get('half') or x.get('downbeat') or x['key'] == 'otra']
            for x in bad[:args.show]:
                print(f"   - {x['name'][:60]:60s} bpm {x['bpm']:6s} fase {x.get('phase_ms', float('nan')):7.1f} ms"
                      f" 1:{x.get('downbeat', '-')} tono {x['key']}")


if __name__ == '__main__':
    main()
