"""
DJ PALOOZA — Integración opcional con rekordbox por XML.

Usa solamente el formato XML que rekordbox exporta e importa de forma oficial
(File > Export Collection in xml format). No lee la base interna de rekordbox.

- Importar: BPM y beatgrid, tonalidad, hot cues y playlists hacia la biblioteca.
  Los datos se guardan como correcciones del usuario y se pueden revertir.
- Exportar: playlists/sets de dj-palooza a un XML que rekordbox puede importar
  (con beatgrid, tonalidad, hot cues y los compases IN/OUT como memory cues).
"""
import json
import os
import re
import urllib.parse
import xml.etree.ElementTree as ET
from xml.sax.saxutils import quoteattr

import library

# Nombre de tonalidad -> Camelot (acepta sostenidos y bemoles)
_NAMES = {
    'C': '8B', 'G': '9B', 'D': '10B', 'A': '11B', 'E': '12B', 'B': '1B', 'F#': '2B', 'C#': '3B',
    'G#': '4B', 'D#': '5B', 'A#': '6B', 'F': '7B',
    'Am': '8A', 'Em': '9A', 'Bm': '10A', 'F#m': '11A', 'C#m': '12A', 'G#m': '1A', 'D#m': '2A',
    'A#m': '3A', 'Fm': '4A', 'Cm': '5A', 'Gm': '6A', 'Dm': '7A',
}
_FLATS = {'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#'}
_CAMELOT_TO_NAME = {v: k for k, v in _NAMES.items()}
HOT_COLORS = [(232, 20, 20), (255, 140, 0), (230, 200, 0), (40, 226, 20), (16, 177, 118), (48, 90, 255), (160, 70, 255), (255, 18, 123)]
UI_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899']


def to_camelot(tonality):
    """'Am', 'F#m', 'Bbm', '8A', '08A' -> '8A'. None si no se reconoce."""
    if not tonality:
        return None
    t = tonality.strip()
    m = re.fullmatch(r'0?(\d{1,2})\s*([ABab])', t)
    if m and 1 <= int(m.group(1)) <= 12:
        return f"{int(m.group(1))}{m.group(2).upper()}"
    m = re.fullmatch(r'([A-Ga-g])([#b♯♭]?)\s*(m|min|minor)?', t)
    if not m:
        return None
    root = m.group(1).upper() + m.group(2).replace('♯', '#').replace('♭', 'b')
    root = _FLATS.get(root, root)
    if root in ('E#', 'B#', 'Cb', 'Fb'):
        root = {'E#': 'F', 'B#': 'C', 'Cb': 'B', 'Fb': 'E'}[root]
    return _NAMES.get(root + ('m' if m.group(3) else ''))


def location_to_path(loc):
    if not loc:
        return ''
    p = urllib.parse.unquote(loc)
    p = re.sub(r'^file://localhost/', '', p)
    p = re.sub(r'^file:///?', '', p)
    if os.name != 'nt' and not p.startswith('/'):
        p = '/' + p
    return os.path.normpath(p)


def path_to_location(path):
    p = os.path.abspath(path).replace('\\', '/')
    if not p.startswith('/'):
        p = '/' + p
    return 'file://localhost' + urllib.parse.quote(p, safe='/:')


# =============================================================================
# Importación
# =============================================================================
def parse(xml_text):
    root = ET.fromstring(xml_text)
    if root.tag != 'DJ_PLAYLISTS':
        raise ValueError('No es un XML de rekordbox (falta DJ_PLAYLISTS)')
    tracks = {}
    coll = root.find('COLLECTION')
    for el in (coll.findall('TRACK') if coll is not None else []):
        tid = el.get('TrackID')
        tempos = [t for t in el.findall('TEMPO')]
        marks = el.findall('POSITION_MARK')
        tracks[tid] = {
            'rbId': tid,
            'name': el.get('Name') or '',
            'artist': el.get('Artist') or '',
            'path': location_to_path(el.get('Location')),
            'bpm': float(el.get('AverageBpm') or 0) or None,
            'tonality': el.get('Tonality') or '',
            'tempo': [{'start': float(t.get('Inizio', 0)), 'bpm': float(t.get('Bpm', 0)),
                       'beat': int(t.get('Battito', 1) or 1)} for t in tempos],
            'hotcues': [{'num': int(m.get('Num')), 'start': float(m.get('Start', 0)), 'name': m.get('Name') or ''}
                        for m in marks if m.get('Num') not in (None, '-1') and m.get('Type', '0') == '0'],
        }
    playlists = []

    def walk(node, prefix):
        for child in node.findall('NODE'):
            name = child.get('Name') or ''
            if child.get('Type') == '0':
                walk(child, f"{prefix}{name} / " if name and name != 'ROOT' else prefix)
            else:
                keys = [t.get('Key') for t in child.findall('TRACK')]
                playlists.append({'name': prefix + name, 'keyType': child.get('KeyType', '0'), 'keys': keys})

    pl_root = root.find('PLAYLISTS')
    if pl_root is not None:
        walk(pl_root, '')
    return tracks, playlists


def _match_index():
    """Índices de la biblioteca por ruta normalizada y por nombre de archivo."""
    by_path, by_name = {}, {}
    for t in library.list_tracks():
        full = library.get_track(t['id'])
        p = os.path.normcase(os.path.normpath(full.get('path') or ''))
        by_path[p] = t['id']
        by_name.setdefault(os.path.basename(p), t['id'])
    return by_path, by_name


def grid_offset(tempo, bpm):
    """Primer downbeat >= 0 a partir del primer TEMPO de rekordbox."""
    if not tempo:
        return None
    t0 = tempo[0]
    b = t0['bpm'] or bpm
    if not b:
        return None
    beat = 60.0 / b
    bar = 4 * beat
    downbeat = t0['start'] - (max(1, t0['beat']) - 1) * beat
    off = downbeat % bar
    if off > bar - 0.002:
        off = 0.0
    return round(off, 4)


def _rekordbox_grid_is_better(lib_id, rb_bpm, rb_off):
    """True si el grid de rekordbox alinea igual o mejor que el análisis propio con el bombo."""
    full = library.get_track(lib_id)
    a = (full or {}).get('analysis') or {}
    if not a.get('bpm') or not full.get('path'):
        return True
    try:
        y = library.decode_mono(full['path'], library.SR)
        onsets = library.kick_onsets(y, library.SR)
    except Exception as e:
        print(f"[rekordbox] no se pudo comparar el grid de {lib_id}: {e}")
        return True
    ours = library.kick_alignment(onsets, a['bpm'], a.get('gridOffset') or 0.0)
    theirs = library.kick_alignment(onsets, rb_bpm, rb_off)
    return theirs >= ours - 0.05


def import_xml(xml_text, options):
    """options: grid, key, cues, cuesOverwrite, playlists (bools). Devuelve un informe."""
    tracks, playlists = parse(xml_text)
    by_path, by_name = _match_index()
    matched = {}
    unmatched = []
    stats = {'tracks': len(tracks), 'matched': 0, 'grid': 0, 'key': 0, 'cues': 0, 'playlists': 0}

    for rb_id, t in tracks.items():
        p = os.path.normcase(t['path'])
        lib_id = by_path.get(p) or by_name.get(os.path.basename(p))
        if not lib_id:
            unmatched.append(t['name'] or os.path.basename(t['path']))
            continue
        matched[rb_id] = lib_id
        stats['matched'] += 1
        patch = {}
        rb_info = {}
        if options.get('grid', True) and (t['tempo'] or t['bpm']):
            bpm = (t['tempo'][0]['bpm'] if t['tempo'] else None) or t['bpm']
            off = grid_offset(t['tempo'], bpm)
            use_rb = bool(bpm)
            if use_rb and off is not None and options.get('gridPolicy', 'best') == 'best':
                # Se queda con el grid que mejor coincide con los golpes de bombo del audio
                use_rb = _rekordbox_grid_is_better(lib_id, bpm, off)
            if use_rb:
                patch['bpm'] = round(bpm, 2)
                rb_info['bpm'] = round(bpm, 2)
                if off is not None:
                    patch['gridOffset'] = off
                    rb_info['gridOffset'] = off
                stats['grid'] += 1
            elif bpm:
                stats['gridKept'] = stats.get('gridKept', 0) + 1
        if options.get('key', True):
            cam = to_camelot(t['tonality'])
            if cam:
                patch['camelot'] = cam
                patch['key'] = _CAMELOT_TO_NAME.get(cam, t['tonality'])
                rb_info['camelot'] = cam
                stats['key'] += 1
        if patch:
            patch['rekordbox'] = rb_info
            library.update_user(lib_id, patch)
        if options.get('cues', True) and t['hotcues']:
            current = library.get_track(lib_id).get('cues') or []
            if not current or options.get('cuesOverwrite'):
                cues = [{'slot': c['num'], 'time': c['start'], 'color': UI_COLORS[c['num'] % 8], 'label': c['name']}
                        for c in t['hotcues'] if 0 <= c['num'] < 8]
                library.set_cues(lib_id, cues)
                stats['cues'] += len(cues)

    if options.get('playlists', True):
        existing = {p['name'] for p in library.list_playlists()}
        for pl in playlists:
            ids = []
            for k in pl['keys']:
                if pl['keyType'] == '0':
                    lib_id = matched.get(k)
                else:  # KeyType 1: la clave es la ubicación del archivo
                    p = os.path.normcase(location_to_path(k))
                    lib_id = by_path.get(p) or by_name.get(os.path.basename(p))
                if lib_id:
                    ids.append(lib_id)
            if not ids:
                continue
            name = f"rekordbox / {pl['name']}"
            if name in existing:
                name += ' (importada)'
            library.save_playlist({'name': name, 'kind': 'playlist', 'trackIds': ids})
            stats['playlists'] += 1

    stats['unmatched'] = unmatched[:50]
    stats['unmatchedCount'] = len(unmatched)
    return stats


def revert_import():
    """Quita los datos importados de rekordbox (vuelve al análisis propio)."""
    n = 0
    for t in library.list_tracks():
        with library._db_lock:
            row = library.db().execute("SELECT user FROM tracks WHERE id=?", (t['id'],)).fetchone()
        user = json.loads(row['user'] or '{}')
        rb = user.get('rekordbox')
        if not rb:
            continue
        patch = {'rekordbox': None}
        for k in ('bpm', 'gridOffset', 'camelot'):
            if k in rb and user.get(k) == rb[k]:
                patch[k] = None
        if 'camelot' in rb and user.get('camelot') == rb['camelot']:
            patch['key'] = None
        library.update_user(t['id'], patch)
        n += 1
    return n


# =============================================================================
# Exportación
# =============================================================================
def _kind(ext):
    return {'mp3': 'MP3 File', 'm4a': 'M4A File', 'aac': 'M4A File', 'flac': 'FLAC File', 'wav': 'WAV File',
            'aiff': 'AIFF File', 'aif': 'AIFF File'}.get(ext.lower(), f'{ext.upper()} File')


def export_xml(playlist_ids=None):
    pls = library.list_playlists()
    if playlist_ids:
        wanted = {int(i) for i in playlist_ids}
        pls = [p for p in pls if p['id'] in wanted]
    ids = []
    for p in pls:
        for tid in p['trackIds']:
            if tid not in ids:
                ids.append(tid)
    if not playlist_ids:
        ids = [t['id'] for t in library.list_tracks()]

    num = {}
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<DJ_PLAYLISTS Version="1.0.0">',
           '  <PRODUCT Name="dj-palooza" Version="1.0" Company=""/>']
    rows = []
    for tid in ids:
        t = library.get_track(tid)
        if not t or not t.get('path'):
            continue
        n = len(num) + 1
        num[tid] = n
        bpm = t.get('bpm') or 0
        attrs = {
            'TrackID': n, 'Name': t.get('title') or '', 'Artist': t.get('artist') or '',
            'Kind': _kind(t.get('ext') or ''), 'TotalTime': int(t.get('duration') or 0),
            'AverageBpm': f"{bpm:.2f}", 'Tonality': t.get('key') or '',
            'Location': path_to_location(t['path']),
        }
        if os.path.isfile(t['path']):
            attrs['Size'] = os.path.getsize(t['path'])
        rows.append('    <TRACK ' + ' '.join(f'{k}={quoteattr(str(v))}' for k, v in attrs.items()) + '>')
        if bpm and t.get('gridOffset') is not None:
            rows.append(f'      <TEMPO Inizio="{float(t["gridOffset"]):.3f}" Bpm="{bpm:.2f}" Metro="4/4" Battito="1"/>')
        for c in t.get('cues') or []:
            r, g, b = HOT_COLORS[c['slot'] % 8]
            rows.append(f'      <POSITION_MARK Name={quoteattr(c.get("label") or "")} Type="0" Start="{c["time"]:.3f}" '
                        f'Num="{c["slot"]}" Red="{r}" Green="{g}" Blue="{b}"/>')
        # Compases de entrada/salida como memory cues
        if bpm:
            bar = 240.0 / bpm
            off = float(t.get('gridOffset') or 0)
            for label, b_ in (('IN', t.get('entryBar')), ('OUT', t.get('exitBar'))):
                if b_:
                    rows.append(f'      <POSITION_MARK Name="{label}" Type="0" Start="{off + (int(b_) - 1) * bar:.3f}" Num="-1"/>')
        rows.append('    </TRACK>')
    out.append(f'  <COLLECTION Entries="{len(num)}">')
    out.extend(rows)
    out.append('  </COLLECTION>')
    out.append('  <PLAYLISTS>')
    out.append('    <NODE Type="0" Name="ROOT" Count="1">')
    out.append(f'      <NODE Type="0" Name="dj-palooza" Count="{len(pls)}">')
    for p in pls:
        keys = [num[t] for t in p['trackIds'] if t in num]
        out.append(f'        <NODE Name={quoteattr(p["name"])} Type="1" KeyType="0" Entries="{len(keys)}">')
        out.extend(f'          <TRACK Key="{k}"/>' for k in keys)
        out.append('        </NODE>')
    out.append('      </NODE>')
    out.append('    </NODE>')
    out.append('  </PLAYLISTS>')
    out.append('</DJ_PLAYLISTS>')
    return '\n'.join(out)
