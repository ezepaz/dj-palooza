"""
DJ PALOOZA — Informe: análisis propio (librosa) contra los valores del XML oficial de rekordbox.

    python tools/compare_rekordbox.py export-recordbox.xml [--db library.db] [--csv informe.csv]

Lee la base en solo lectura y compara la columna `analysis` (lo que calculó la app, no las
correcciones del usuario) con la grilla y la tonalidad que rekordbox dejó en su XML.
"""
import argparse
import csv
import json
import os
import sqlite3
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import rekordbox_xml  # noqa: E402  (solo parse/grid_offset/to_camelot: no toca la base)


def camelot_parts(c):
    try:
        return int(c[:-1]), c[-1].upper()
    except (TypeError, ValueError, IndexError):
        return None


def key_relation(ours, theirs):
    a, b = camelot_parts(ours), camelot_parts(theirs)
    if not a or not b:
        return 'sin dato'
    if a == b:
        return 'igual'
    if a[0] == b[0]:
        return 'relativa'  # misma armadura (mayor/menor relativa)
    if a[1] == b[1] and (a[0] - b[0]) % 12 in (1, 11):
        return 'vecina'
    return 'otra'


def bpm_relation(ours, theirs):
    if not ours or not theirs:
        return 'sin dato'
    if abs(ours - theirs) <= 0.05:
        return 'igual'
    if abs(ours - theirs) <= 0.5:
        return 'cerca'
    for f, name in ((2, 'doble'), (0.5, 'mitad'), (1.5, '3/2'), (2 / 3, '2/3')):
        if abs(ours - theirs * f) <= 0.1 * f:
            return name
    return 'otro'


def wrap(x, period):
    return (x + period / 2) % period - period / 2


def main():
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')  # consola de Windows (cp1252)
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('xml')
    ap.add_argument('--db', default=os.environ.get('DJ_PALOOZA_DB') or os.path.join(ROOT, 'library.db'))
    ap.add_argument('--csv')
    args = ap.parse_args()

    with open(args.xml, encoding='utf-8') as f:
        rb_tracks, _ = rekordbox_xml.parse(f.read())
    by_path, by_name = {}, {}
    for t in rb_tracks.values():
        p = os.path.normcase(t['path'])
        by_path[p] = t
        by_name.setdefault(os.path.basename(p), t)

    con = sqlite3.connect(f"file:{args.db}?mode=ro", uri=True)
    rows = con.execute('SELECT id, path, title, analysis FROM tracks WHERE analysis IS NOT NULL').fetchall()
    out = []
    for tid, path, title, analysis in rows:
        p = os.path.normcase(path or '')
        rb = by_path.get(p) or by_name.get(os.path.basename(p))
        if not rb:
            continue
        a = json.loads(analysis or '{}')
        ours_bpm, ours_off = a.get('bpm'), a.get('gridOffset')
        rb_bpm = (rb['tempo'][0]['bpm'] if rb['tempo'] else None) or rb['bpm']
        rb_off = rekordbox_xml.grid_offset(rb['tempo'], rb_bpm)
        rel_bpm = bpm_relation(ours_bpm, rb_bpm)
        phase_ms = bar_shift = None
        if rel_bpm in ('igual', 'cerca') and ours_off is not None and rb_off is not None:
            beat = 60.0 / rb_bpm
            phase_ms = round(wrap(ours_off - rb_off, beat) * 1000, 1)
            d_bar = wrap(ours_off - rb_off, 4 * beat)
            bar_shift = round(d_bar / beat)  # cuántos beats está corrido el 1 del compás
        ours_cam = a.get('camelot')
        rb_cam = rekordbox_xml.to_camelot(rb['tonality'])
        out.append({
            'id': tid, 'titulo': title or os.path.basename(path or ''),
            'bpm_propio': ours_bpm, 'bpm_rekordbox': rb_bpm, 'bpm': rel_bpm,
            'tempos_rekordbox': len(rb['tempo']),
            'fase_ms': phase_ms, 'downbeat_corrido_beats': bar_shift,
            'tono_propio': ours_cam, 'tono_rekordbox': rb_cam, 'tono': key_relation(ours_cam, rb_cam),
            'confianza_tono': a.get('keyConfidence'),
        })

    n = len(out)
    print(f"Temas comparados: {n} (de {len(rows)} analizados en la base; {len(rb_tracks)} en el XML)")
    if not n:
        return

    def share(key, value):
        k = sum(1 for r in out if r[key] == value)
        return f"{k} ({100 * k / n:.0f} %)"

    print("\nBPM:", ', '.join(f"{v} {share('bpm', v)}" for v in ('igual', 'cerca', 'doble', 'mitad', '3/2', '2/3', 'otro', 'sin dato')
                               if any(r['bpm'] == v for r in out)))
    var = [r for r in out if r['tempos_rekordbox'] > 1]
    if var:
        print(f"  {len(var)} temas tienen varios tempos en rekordbox (BPM variable o grilla corregida a mano)")
    ph = [abs(r['fase_ms']) for r in out if r['fase_ms'] is not None]
    if ph:
        ph.sort()
        print(f"Fase de la grilla (|propio - rekordbox|, con el mismo BPM, {len(ph)} temas): mediana {statistics.median(ph):.1f} ms,"
              f" p90 {ph[int(len(ph) * 0.9) - 1 if len(ph) > 1 else 0]:.1f} ms, máx {ph[-1]:.1f} ms;"
              f" {sum(1 for x in ph if x <= 10)} a 10 ms o menos, {sum(1 for x in ph if x > 30)} a más de 30 ms")
    bs = [r['downbeat_corrido_beats'] for r in out if r['downbeat_corrido_beats'] is not None]
    if bs:
        same = sum(1 for b in bs if b == 0)
        print(f"Downbeat (el 1 del compás): igual en {same} de {len(bs)} ({100 * same / len(bs):.0f} %);"
              f" corrido 1 beat: {sum(1 for b in bs if abs(b) == 1)}, 2 beats: {sum(1 for b in bs if abs(b) == 2)}")
    print("Tonalidad:", ', '.join(f"{v} {share('tono', v)}" for v in ('igual', 'relativa', 'vecina', 'otra', 'sin dato')
                                   if any(r['tono'] == v for r in out)))

    bad = [r for r in out if r['bpm'] not in ('igual', 'cerca') or (r['fase_ms'] is not None and abs(r['fase_ms']) > 30)
           or (r['downbeat_corrido_beats'] not in (None, 0)) or r['tono'] == 'otra']
    if bad:
        print(f"\nTemas para revisar ({len(bad)}):")
        for r in bad[:40]:
            print(f"  {r['titulo'][:48]:<48} BPM {r['bpm_propio']} vs {r['bpm_rekordbox']} ({r['bpm']})"
                  f"  fase {r['fase_ms']} ms  1 corrido {r['downbeat_corrido_beats']}  tono {r['tono_propio']} vs {r['tono_rekordbox']} ({r['tono']})")
    if args.csv:
        with open(args.csv, 'w', newline='', encoding='utf-8') as f:
            w = csv.DictWriter(f, fieldnames=list(out[0].keys()))
            w.writeheader()
            w.writerows(out)
        print(f"\nDetalle en {args.csv}")


if __name__ == '__main__':
    main()
