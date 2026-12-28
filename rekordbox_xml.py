"""
DJ PALOOZA — Integración opcional con rekordbox por XML.

Usa solamente el formato XML que rekordbox exporta e importa de forma oficial
(File > Export Collection in xml format). No lee la base interna de rekordbox.

- Importar: BPM y beatgrid, tonalidad, hot cues, metadatos (álbum, género, año, sello,
  comentario, estrellas, color, fecha de alta, reproducciones) y playlists hacia la biblioteca.
  Los datos se guardan como correcciones del usuario y se pueden revertir.
- Guardar todo: cada tema del XML queda en la tabla `rekordbox` (también los que todavía no
  están en la biblioteca, y los cambios de tempo de los temas con BPM variable). Al agregar
  después esas carpetas, los temas entran con su grilla, tonalidad, cues y metadatos.
- Los archivos de fábrica de rekordbox/Pioneer (sampler, demos) no se usan.
- Exportar: playlists/sets de dj-palooza a un XML que rekordbox puede importar
  (con beatgrid, tonalidad, hot cues y los compases IN/OUT como memory cues).
"""
import json
import math
import os
import re
import time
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
# Archivos de fábrica de rekordbox/Pioneer: no son del usuario y no se usan
FACTORY_PARTS = ('/rekordbox/sampler/', '/pioneerdj/demo tracks/', '/pioneer dj/demo tracks/')
XML_NAMES = ('export-recordbox.xml', 'export-rekordbox.xml', 'rekordbox.xml')


def is_factory(path):
    p = (path or '').replace('\\', '/').lower()
    return any(part in p for part in FACTORY_PARTS)


def _float(v):
    try:
        return float(v or 0)
    except ValueError:
        return 0.0


def _mark(m):
    """POSITION_MARK: Type 0 cue, 4 loop; Num 0-7 hot cue A-H, -1 memory cue."""
    rgb = None
    if m.get('Red') is not None:
        try:
            rgb = [int(m.get('Red')), int(m.get('Green') or 0), int(m.get('Blue') or 0)]
        except ValueError:
            rgb = None
    end = m.get('End')
    return {'type': int(m.get('Type', 0) or 0), 'num': int(m.get('Num', -1) or 0), 'start': _float(m.get('Start')),
            'end': _float(end) if end not in (None, '') else None, 'name': m.get('Name') or '', 'rgb': rgb}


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
            'bpm': _float(el.get('AverageBpm')) or None,
            'tonality': el.get('Tonality') or '',
            'tempo': [{'start': _float(t.get('Inizio')), 'bpm': _float(t.get('Bpm')),
                       'beat': int(t.get('Battito', 1) or 1), 'metro': t.get('Metro') or '4/4'} for t in tempos],
            'hotcues': [{'num': int(m.get('Num')), 'start': _float(m.get('Start')), 'name': m.get('Name') or ''}
                        for m in marks if m.get('Num') not in (None, '-1') and m.get('Type', '0') == '0'],
            'marks': [_mark(m) for m in marks],
            'attrs': dict(el.attrib),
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


# -----------------------------------------------------------------------------
# Línea de tiempo: rekordbox contra el audio de la app
# -----------------------------------------------------------------------------
# Los M4A (AAC) traen al principio unas muestras de arranque del codificador (1024 en los bajados
# de YouTube) que el archivo marca para saltear. La app las saltea (PyAV y Chrome); rekordbox no.
# Entonces, en los M4A, cada posición del XML (grilla, cues) cae ese tanto más tarde que el audio que
# suena en la app. Medido el 28/12 con 25 temas que arrancan con un golpe: el primer beat de
# rekordbox cae 20 ms (mediana) después del primer golpe del archivo, y el arranque es de 21,3 ms
# (1024 muestras a 48 kHz). En AIFF y FLAC coinciden (±2 ms). En los MP3 con encabezado LAME
# rekordbox se corre 25 o 50 ms según el archivo: no es fijo y no se toca.
# Lo importado se guarda ya corrido (user.rekordbox.shift = lo que se restó). Las memorias, loops y
# tempos guardados en user.rekordbox quedan como vinieron (solo se usan para exportar).
MP4_EXTS = ('.m4a', '.mp4', '.m4b')


def timeline_shift(path):
    """Segundos que hay que restar a una posición de rekordbox para que caiga en el audio de la app."""
    if not path or os.path.splitext(path)[1].lower() not in MP4_EXTS or not os.path.isfile(path):
        return 0.0
    try:
        import av
        with av.open(path) as f:
            s = f.streams.audio[0]
            for pk in f.demux(s):
                if pk.pts is not None:
                    shift = -float(pk.pts * s.time_base)
                    # Solo un arranque de codificador (unos ms); otra cosa no está medida
                    return round(shift, 6) if 0 < shift <= 0.1 else 0.0
    except Exception as e:
        print(f"[rekordbox] no se pudo leer el arranque de {path}: {e}")
    return 0.0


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


def _stars(rating):
    """Rating del XML (0, 51, 102, 153, 204, 255) a estrellas 0-5."""
    try:
        r = int(rating or 0)
    except ValueError:
        return 0
    return max(0, min(5, int(round(r / 51)))) if r else 0


def _colour(c):
    m = re.fullmatch(r'0x([0-9A-Fa-f]{6})', (c or '').strip())
    return '#' + m.group(1).lower() if m else ''


def _entry(t):
    """Todo lo que rekordbox sabe de un tema, listo para guardar (incluye los atributos crudos)."""
    a = t.get('attrs') or {}

    def num(k):
        try:
            return int(float(a.get(k) or 0)) or None
        except ValueError:
            return None
    return {
        'path': t['path'], 'rbId': t['rbId'], 'name': t['name'], 'artist': t['artist'],
        'album': a.get('Album') or '', 'genre': a.get('Genre') or '', 'label': a.get('Label') or '',
        'remixer': a.get('Remixer') or '', 'mix': a.get('Mix') or '', 'composer': a.get('Composer') or '',
        'grouping': a.get('Grouping') or '', 'comments': a.get('Comments') or '',
        'year': num('Year'), 'playCount': num('PlayCount') or 0, 'rating': _stars(a.get('Rating')),
        'colour': _colour(a.get('Colour')), 'dateAdded': a.get('DateAdded') or '',
        'bpm': t['bpm'], 'tonality': t['tonality'], 'camelot': to_camelot(t['tonality']),
        'tempo': t['tempo'], 'marks': t.get('marks') or [], 'attrs': a,
    }


def _richness(e):
    return len(e['tempo']) * 2 + len(e['marks']) + (1 if e['camelot'] else 0) + (1 if e['album'] or e['genre'] else 0)


def capture(tracks):
    """Guarda en la base todo lo del XML (sin los archivos de fábrica). Devuelve (temas, de fábrica)."""
    best = {}
    factory = 0
    for t in tracks.values():
        if not t['path']:
            continue
        if is_factory(t['path']):
            factory += 1
            continue
        e = _entry(t)
        k = os.path.normcase(e['path'])
        # El mismo archivo dos veces (rekordbox distingue mayúsculas en la ruta): el más completo
        if k not in best or _richness(e) > _richness(best[k]):
            best[k] = e
    entries = list(best.values())
    library.rb_store(entries)
    return entries, factory


def _user(lib_id):
    with library._db_lock:
        row = library.db().execute("SELECT user FROM tracks WHERE id=?", (lib_id,)).fetchone()
    return json.loads(row['user'] or '{}') if row else {}


def meta_patch(e, user):
    """Metadatos de rekordbox que el tema todavía no tiene (no pisa lo que editó el usuario)."""
    want = {'album': e.get('album'), 'genre': e.get('genre'), 'year': e.get('year'), 'label': e.get('label'),
            'comment': e.get('comments'), 'rating': e.get('rating'), 'color': e.get('colour'),
            'dateAdded': e.get('dateAdded'), 'rbPlayCount': e.get('playCount')}
    return {k: v for k, v in want.items() if v not in (None, '', 0) and user.get(k) in (None, '')}


def _hex(rgb):
    return '#%02x%02x%02x' % tuple(max(0, min(255, int(c))) for c in rgb)


def apply_entry(lib_id, e, options, stats):
    """Pasa a un tema de la biblioteca lo que rekordbox sabía de él (según options)."""
    _fix_track_timeline(lib_id, e)  # lo importado antes, al audio de la app (antes de mirar nada)
    user = _user(lib_id)
    rb_info = dict(user.get('rekordbox') or {})
    patch = {}
    tempo = e.get('tempo') or []
    shift = 0.0
    if options.get('grid', True) or options.get('cues', True):
        shift = timeline_shift((library.get_track(lib_id) or {}).get('path'))
    if options.get('grid', True) and (tempo or e.get('bpm')):
        bpm = (tempo[0]['bpm'] if tempo else None) or e.get('bpm')
        off = grid_offset(tempo, bpm)
        if off is not None and shift:
            # Se resta sin dar la vuelta al compás: los compases quedan numerados como en rekordbox
            off = round(off - shift, 4)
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
            rb_info['shift'] = shift
            stats['grid'] = stats.get('grid', 0) + 1
        elif bpm:
            stats['gridKept'] = stats.get('gridKept', 0) + 1
    if len(tempo) > 1:
        rb_info['tempos'] = tempo  # BPM variable: queda guardado para cuando el motor lo use
    if options.get('key', True):
        cam = e.get('camelot') or to_camelot(e.get('tonality'))
        if cam:
            patch['camelot'] = cam
            patch['key'] = _CAMELOT_TO_NAME.get(cam, e.get('tonality'))
            rb_info['camelot'] = cam
            stats['key'] = stats.get('key', 0) + 1
    if options.get('meta', True):
        meta = meta_patch(e, user)
        if meta:
            patch.update(meta)
            rb_info['meta'] = dict(rb_info.get('meta') or {}, **meta)
            stats['meta'] = stats.get('meta', 0) + 1
    memory = [m for m in e.get('marks') or [] if m['num'] < 0 or m['type'] == 4]
    if memory:
        rb_info['memory'] = memory  # memory cues y loops guardados
    if patch or rb_info != (user.get('rekordbox') or {}):
        patch['rekordbox'] = rb_info
        library.update_user(lib_id, patch)
    hot = [m for m in e.get('marks') or [] if 0 <= m['num'] < 8 and m['type'] == 0]
    if options.get('cues', True) and hot:
        current = (library.get_track(lib_id) or {}).get('cues') or []
        if not current or options.get('cuesOverwrite'):
            cues = [{'slot': m['num'], 'time': round(max(0.0, m['start'] - shift), 4),
                     'color': _hex(m['rgb']) if m.get('rgb') else UI_COLORS[m['num'] % 8],
                     'label': m['name']} for m in hot]
            library.set_cues(lib_id, cues)
            stats['cues'] = stats.get('cues', 0) + len(cues)
            if 'shift' not in rb_info:
                rb_info['shift'] = shift
                library.update_user(lib_id, {'rekordbox': rb_info})


def apply_stored(ids):
    """Temas recién agregados a la biblioteca: les pasa lo que rekordbox sabía de ellos."""
    stats = {'applied': 0}
    for lib_id in ids or []:
        t = library.get_track(lib_id) or {}
        e = library.rb_find(t.get('path'))
        if not e or _user(lib_id).get('rekordbox'):
            continue
        apply_entry(lib_id, e, {'grid': True, 'key': True, 'cues': True, 'meta': True, 'gridPolicy': 'best'}, stats)
        stats['applied'] += 1
    return stats


def _fix_track_timeline(lib_id, e):
    """Lo que se importó de rekordbox antes de corregir el arranque de los M4A (28/12) pasa a la línea
    de tiempo de la app. Solo se corre lo que sigue igual a como vino: una grilla o un cue que tocaste
    quedan como están. `e` son los datos crudos del XML de ese tema. Devuelve los cues movidos, o None
    si no había nada que hacer."""
    full = library.get_track(lib_id) or {}
    if os.path.splitext(full.get('path') or '')[1].lower() not in MP4_EXTS or not e:
        return None
    user = _user(lib_id)
    rb = user.get('rekordbox')
    if not isinstance(rb, dict) or 'shift' in rb:
        return None
    shift = timeline_shift(full['path'])
    rb = dict(rb, shift=shift)
    patch = {'rekordbox': rb, '_reanalyzeBass': False}
    moved = 0
    if shift:
        if rb.get('gridOffset') is not None:
            old = float(rb['gridOffset'])
            rb['gridOffset'] = round(old - shift, 4)
            if user.get('gridOffset') is not None and abs(float(user['gridOffset']) - old) < 0.0005:
                patch['gridOffset'] = rb['gridOffset']
        hot = {m['num']: m['start'] for m in e.get('marks') or [] if 0 <= m['num'] < 8 and m['type'] == 0}
        cues = full.get('cues') or []
        for c in cues:
            if c.get('slot') in hot and abs(float(c['time']) - hot[c['slot']]) < 0.0005:
                c['time'] = round(max(0.0, float(c['time']) - shift), 4)
                moved += 1
        if moved:
            library.set_cues(lib_id, cues)
    library.update_user(lib_id, patch)
    return moved


def fix_timeline():
    """Al arrancar: todos los M4A con datos de rekordbox que todavía no se pasaron (ver arriba)."""
    stats = {'fixed': 0, 'cues': 0}
    for t in library.list_tracks():
        if '.' + (t.get('ext') or '').lower().lstrip('.') not in MP4_EXTS:
            continue
        full = library.get_track(t['id']) or {}
        moved = _fix_track_timeline(t['id'], library.rb_find(full.get('path')))
        if moved is not None:
            stats['fixed'] += 1
            stats['cues'] += moved
    return stats


def find_xml():
    env = os.environ.get('DJ_PALOOZA_REKORDBOX_XML')
    if env:
        return env if os.path.isfile(env) else None
    for name in XML_NAMES:
        p = os.path.join(library.BASE_DIR, name)
        if os.path.isfile(p):
            return p
    return None


def capture_on_start():
    """Si hay un XML de rekordbox nuevo en la carpeta de la app, guarda todo lo que trae y completa
    los metadatos de los temas que ya están (sin tocar su grilla, tonalidad ni cues)."""
    path = find_xml()
    if not path:
        return None
    st = os.stat(path)
    sig = f"{os.path.basename(path)}:{st.st_size}:{int(st.st_mtime)}"
    if library.get_setting('rekordboxXml') == sig:
        return None
    with open(path, encoding='utf-8') as f:
        tracks, _ = parse(f.read())
    entries, factory = capture(tracks)
    by_path, by_name = _match_index()
    stats = {}
    for e in entries:
        p = os.path.normcase(e['path'])
        lib_id = by_path.get(p) or by_name.get(os.path.basename(p))
        if lib_id:
            apply_entry(lib_id, e, {'grid': False, 'key': False, 'cues': False, 'meta': True}, stats)
    info = {'file': os.path.basename(path), 'mtime': st.st_mtime, 'stored': len(entries), 'factory': factory,
            'captured': time.time()}
    library.set_setting('rekordboxXml', sig)
    library.set_setting('rekordboxXmlInfo', info)
    return dict(info, meta=stats.get('meta', 0))


def import_xml(xml_text, options):
    """options: grid, key, cues, cuesOverwrite, meta, playlists (bools). Devuelve un informe."""
    tracks, playlists = parse(xml_text)
    entries, factory = capture(tracks)
    by_path, by_name = _match_index()
    matched = {}
    unmatched = []
    stats = {'tracks': len(tracks), 'stored': len(entries), 'factory': factory, 'matched': 0, 'grid': 0, 'key': 0,
             'cues': 0, 'meta': 0, 'playlists': 0}
    rb_by_path = {os.path.normcase(e['path']): e for e in entries}
    for rb_id, t in tracks.items():
        if not t['path'] or is_factory(t['path']):
            continue
        p = os.path.normcase(t['path'])
        lib_id = by_path.get(p) or by_name.get(os.path.basename(p))
        if not lib_id:
            unmatched.append(t['name'] or os.path.basename(t['path']))
            continue
        first = lib_id not in matched.values()
        matched[rb_id] = lib_id
        if first:  # el mismo archivo dos veces en el XML se aplica una sola vez (con el más completo)
            stats['matched'] += 1
            apply_entry(lib_id, rb_by_path.get(p) or _entry(t), options, stats)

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
        # BPM y comienzo de la grilla van juntos: si el usuario tocó uno, queda su grilla entera
        grid = [k for k in ('bpm', 'gridOffset') if k in rb]
        if grid and all(user.get(k) == rb[k] for k in grid):
            patch.update({k: None for k in grid})
        for k, v in (rb.get('meta') or {}).items():
            if user.get(k) == v:
                patch[k] = None
        if 'camelot' in rb and user.get('camelot') == rb['camelot']:
            patch['camelot'] = None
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


def _rgb(hex_color):
    m = re.fullmatch(r'#?([0-9A-Fa-f]{6})', (hex_color or '').strip())
    return tuple(int(m.group(1)[i:i + 2], 16) for i in (0, 2, 4)) if m else None


def _meta_attrs(t):
    """Datos del tema (género, estrellas, color...) en atributos del XML de rekordbox."""
    a = {}
    for k, xk in (('album', 'Album'), ('genre', 'Genre'), ('label', 'Label'), ('comment', 'Comments'),
                  ('dateAdded', 'DateAdded')):
        if t.get(k):
            a[xk] = t[k]
    try:
        if t.get('year'):
            a['Year'] = int(t['year'])
        if t.get('rating'):
            a['Rating'] = max(0, min(5, int(t['rating']))) * 51
        if t.get('rbPlayCount'):
            a['PlayCount'] = int(t['rbPlayCount'])
    except (TypeError, ValueError):
        pass
    rgb = _rgb(t.get('color'))
    if rgb:
        a['Colour'] = '0x%02X%02X%02X' % rgb
    return a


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
        attrs.update(_meta_attrs(t))
        rb = _user(tid).get('rekordbox') or {}
        # Lo de la app está en el audio que suena; rekordbox cuenta también el arranque del AAC
        shift = float(rb['shift']) if 'shift' in rb else timeline_shift(t['path'])
        rows.append('    <TRACK ' + ' '.join(f'{k}={quoteattr(str(v))}' for k, v in attrs.items()) + '>')
        tempos = rb.get('tempos') or []
        same_grid = (tempos and rb.get('bpm') == bpm and t.get('gridOffset') is not None
                     and abs(float(rb.get('gridOffset') or 0) - float(t['gridOffset'])) < 0.0005)
        if same_grid:
            # BPM variable de rekordbox (el grid no se tocó desde que se importó)
            for tp in tempos:
                rows.append(f'      <TEMPO Inizio="{tp["start"]:.3f}" Bpm="{tp["bpm"]:.2f}" '
                            f'Metro={quoteattr(tp.get("metro") or "4/4")} Battito="{int(tp.get("beat") or 1)}"/>')
        elif bpm and t.get('gridOffset') is not None:
            inizio, battito = float(t['gridOffset']) + shift, 1
            if inizio < 0:
                # La grilla empieza un pelito antes del audio: el primer beat que sí está
                k = int(math.ceil(-inizio / (60.0 / bpm) - 1e-9))
                inizio, battito = inizio + k * 60.0 / bpm, k % 4 + 1
            rows.append(f'      <TEMPO Inizio="{inizio:.3f}" Bpm="{bpm:.2f}" Metro="4/4" Battito="{battito}"/>')
        used = set()
        for c in t.get('cues') or []:
            r, g, b = _rgb(c.get('color')) or HOT_COLORS[c['slot'] % 8]
            used.add(c['slot'])
            rows.append(f'      <POSITION_MARK Name={quoteattr(c.get("label") or "")} Type="0" Start="{c["time"] + shift:.3f}" '
                        f'Num="{c["slot"]}" Red="{r}" Green="{g}" Blue="{b}"/>')
        # Memory cues y loops que trajo rekordbox
        for m in rb.get('memory') or []:
            slot = m['num'] if m['num'] >= 0 and m['num'] not in used else -1
            end = f' End="{m["end"]:.3f}"' if m.get('type') == 4 and m.get('end') is not None else ''
            rgb = ''.join(f' {k}="{int(v)}"' for k, v in zip(('Red', 'Green', 'Blue'), m.get('rgb') or ()))
            rows.append(f'      <POSITION_MARK Name={quoteattr(m.get("name") or "")} Type="{int(m.get("type") or 0)}" '
                        f'Start="{m["start"]:.3f}"{end} Num="{slot}"{rgb}/>')
        # Compases de entrada/salida como memory cues
        if bpm:
            bar = 240.0 / bpm
            off = float(t.get('gridOffset') or 0)
            for label, b_ in (('IN', t.get('entryBar')), ('OUT', t.get('exitBar'))):
                if b_:
                    rows.append(f'      <POSITION_MARK Name="{label}" Type="0" Start="{max(0.0, off + (int(b_) - 1) * bar + shift):.3f}" Num="-1"/>')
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
