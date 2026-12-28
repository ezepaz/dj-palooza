"""
DJ PALOOZA — Biblioteca y análisis de audio.

- Escanea las carpetas de música y guarda los temas en SQLite (library.db).
- Analiza cada tema: BPM preciso y beatgrid, compases (downbeats), tonalidad
  (Camelot), energía, forma de onda por bandas (graves/medios/agudos) y
  puntos de entrada/salida sugeridos.
- Guarda hot cues, playlists y datos editados por el usuario.

Decodificación con PyAV (pip install av): lee m4a/aac, mp3, flac, aiff, wav, ogg...
"""
import hashlib
import json
import os
import re
import sqlite3
import threading
import time
import traceback
import warnings

import numpy as np

warnings.filterwarnings("ignore")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# DJ_PALOOZA_DB: usar otra base (por ejemplo una copia para probar sin tocar la tuya)
DB_PATH = os.environ.get("DJ_PALOOZA_DB") or os.path.join(BASE_DIR, "library.db")
CACHE_DIR = os.path.join(BASE_DIR, "cache")
TRANSCODE_DIR = os.path.join(CACHE_DIR, "transcode")

ANALYSIS_VERSION = 1
# Método de la grilla con que se analizó cada tema (queda en el análisis como "gridMethod").
# 2 = grilla v2 (medio beat por el bombo, el 1 con varias pistas). No se subió ANALYSIS_VERSION
# a propósito: los temas ya analizados usan la grilla de rekordbox (columna user) y re-analizar
# todo los deja "sin analizar" un rato; los temas nuevos ya salen con v2.
GRID_METHOD = 2
# s: la envolvente de ataques sube después del golpe; la grilla se adelanta esto para quedar en el
# ataque, como rekordbox. Medido el 28/12 en 161 temas: rekordbox pone el primer beat justo donde
# empieza el primer golpe del archivo (AIFF/FLAC, ±2 ms) y nuestra fase caía 23 ms después (mediana;
# M4A igual, con el arranque del AAC descontado). Con esto, error mediano 2,8 ms. Un bombo sintético
# de ataque instantáneo da 14 ms, por eso la prueba con pista armada tolera 15.
GRID_LAG = 0.023
SR = 22050                 # frecuencia de análisis
WF_HOP = 220               # muestras por punto de forma de onda (~100 por segundo)
ONSET_HOP = 256

AUDIO_EXTS = {".m4a", ".mp3", ".ogg", ".webm", ".wav", ".flac", ".aac", ".opus", ".aiff", ".aif"}
# Formatos que Chrome/Edge no reproducen: se convierten a FLAC al pedirlos
NEEDS_TRANSCODE = {".aiff", ".aif"}

YID_RE = re.compile(r"\[([A-Za-z0-9_-]{11})\]")
PREFIX_RE = re.compile(r"^\d+_Tr\d+_")

PITCHES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]
KS_MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
KS_MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])

_db_lock = threading.RLock()


# =============================================================================
# Base de datos
# =============================================================================
def _connect():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


_conn = None


def db():
    global _conn
    if _conn is None:
        _conn = _connect()
        _init_schema(_conn)
    return _conn


def _init_schema(conn):
    with _db_lock:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS tracks (
            id TEXT PRIMARY KEY,
            path TEXT NOT NULL,
            filename TEXT,
            ext TEXT,
            size INTEGER,
            mtime REAL,
            youtube_id TEXT,
            title TEXT,
            artist TEXT,
            missing INTEGER DEFAULT 0,
            added_at REAL,
            analysis TEXT,
            analysis_version INTEGER DEFAULT 0,
            analysis_error TEXT,
            waveform BLOB,
            user TEXT DEFAULT '{}',
            cues TEXT DEFAULT '[]'
        );
        CREATE TABLE IF NOT EXISTS playlists (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            kind TEXT DEFAULT 'playlist',
            track_ids TEXT DEFAULT '[]',
            created REAL,
            updated REAL
        );
        CREATE TABLE IF NOT EXISTS mixes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created REAL,
            enabled INTEGER DEFAULT 1,
            data TEXT
        );
        -- Todo lo que rekordbox sabía de cada tema (de su XML oficial), aunque el tema todavía no
        -- esté en la biblioteca: al agregarlo después, entra con su grilla, tonalidad y cues
        CREATE TABLE IF NOT EXISTS rekordbox (
            path_key TEXT PRIMARY KEY,
            name_key TEXT,
            data TEXT,
            imported REAL
        );
        CREATE INDEX IF NOT EXISTS rekordbox_name ON rekordbox(name_key);
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        );
        -- Historial: cada vez que un tema sonó en el master (al menos 30 s)
        CREATE TABLE IF NOT EXISTS history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            track_id TEXT NOT NULL,
            played_at REAL,
            deck TEXT,
            seconds REAL
        );
        CREATE INDEX IF NOT EXISTS history_track ON history(track_id);
        """)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(tracks)")}
        for name, decl in (("bass", "TEXT"), ("bass_version", "INTEGER DEFAULT 0"),
                           ("bass_error", "TEXT"), ("stems_gain", "REAL")):
            if name not in cols:
                conn.execute(f"ALTER TABLE tracks ADD COLUMN {name} {decl}")
        conn.commit()


# =============================================================================
# Escaneo de carpetas
# =============================================================================
def track_id_for(path):
    m = YID_RE.search(os.path.basename(path))
    if m:
        return m.group(1)
    h = hashlib.sha1(os.path.normcase(os.path.abspath(path)).encode("utf-8")).hexdigest()
    return "f" + h[:10]


def _parse_name(path):
    """Artista y título desde el nombre del archivo."""
    name = os.path.splitext(os.path.basename(path))[0]
    name = PREFIX_RE.sub("", name)
    name = YID_RE.sub("", name).strip()
    # Corchetes truncados al final (p. ej. "[Anjunadee")
    name = re.sub(r"\s*\[[^\]]*$", "", name).strip()
    if " - " in name:
        artist, title = name.split(" - ", 1)
        return artist.strip(), title.strip()
    return "", name


def _read_tags(path):
    try:
        import mutagen
        f = mutagen.File(path, easy=True)
        if not f or not f.tags:
            return "", ""
        title = (f.tags.get("title") or [""])[0]
        artist = (f.tags.get("artist") or [""])[0]
        return str(artist).strip(), str(title).strip()
    except Exception:
        return "", ""


def scan(music_dirs):
    """Agrega/actualiza los temas de las carpetas. Devuelve un resumen."""
    conn = db()
    seen = set()
    added = updated = copies = 0
    added_ids = []
    now = time.time()
    with _db_lock:
        # Archivos que ya están (nombre y tamaño): una copia en otra carpeta no es un tema nuevo
        known = {((r["filename"] or "").lower(), r["size"]): r["id"]
                 for r in conn.execute("SELECT id, filename, size FROM tracks WHERE missing=0")}
    for base in music_dirs:
        if not os.path.isdir(base):
            continue
        for root, _dirs, files in os.walk(base):
            for name in files:
                ext = os.path.splitext(name)[1].lower()
                if ext not in AUDIO_EXTS:
                    continue
                path = os.path.join(root, name)
                tid = track_id_for(path)
                if tid in seen:
                    continue  # mismo ID de YouTube en dos archivos: se usa el primero
                seen.add(tid)
                st = os.stat(path)
                with _db_lock:
                    row = conn.execute("SELECT path, size, mtime FROM tracks WHERE id=?", (tid,)).fetchone()
                    copy_of = known.get((name.lower(), st.st_size)) if row is None else None
                    if copy_of:
                        seen.add(copy_of)
                        copies += 1
                        continue
                    if row is None:
                        artist, title = _read_tags(path)
                        p_artist, p_title = _parse_name(path)
                        yid = YID_RE.search(name)
                        conn.execute(
                            "INSERT INTO tracks (id, path, filename, ext, size, mtime, youtube_id, title, artist, added_at) "
                            "VALUES (?,?,?,?,?,?,?,?,?,?)",
                            (tid, path, name, ext, st.st_size, st.st_mtime, yid.group(1) if yid else None,
                             title or p_title, artist or p_artist, now))
                        added += 1
                        added_ids.append(tid)
                        known[(name.lower(), st.st_size)] = tid
                    else:
                        changed = row["size"] != st.st_size or abs((row["mtime"] or 0) - st.st_mtime) > 1
                        conn.execute(
                            "UPDATE tracks SET path=?, filename=?, ext=?, size=?, mtime=?, missing=0"
                            + (", analysis_version=0" if changed else "") + " WHERE id=?",
                            (path, name, ext, st.st_size, st.st_mtime, tid))
                        if changed or row["path"] != path:
                            updated += 1
    with _db_lock:
        ids = [r["id"] for r in conn.execute("SELECT id FROM tracks").fetchall()]
        missing = [i for i in ids if i not in seen]
        conn.executemany("UPDATE tracks SET missing=1 WHERE id=?", [(i,) for i in missing])
        conn.commit()
    return {"total": len(seen), "added": added, "updated": updated, "missing": len(missing), "addedIds": added_ids,
            "copies": copies}


# =============================================================================
# Consultas
# =============================================================================
def _energy_thresholds():
    """Cortes de energía relativos a la propia biblioteca (quintiles del puntaje)."""
    with _db_lock:
        rows = db().execute("SELECT analysis FROM tracks WHERE analysis IS NOT NULL AND missing=0").fetchall()
    scores = sorted(json.loads(r["analysis"]).get("energyScore", 0) for r in rows)
    if len(scores) < 10:
        return None
    return [scores[int(len(scores) * q)] for q in (0.2, 0.4, 0.6, 0.8)]


def _relative_energy(score, cuts):
    if score is None or not cuts:
        return None
    return 1 + sum(1 for c in cuts if score > c)


def _has_col(row, name):
    return name in row.keys()


def _bass_version():
    import bass
    return bass.BASS_VERSION


def _row_to_track(row, full=False, cuts=None, plays=None):
    analysis = json.loads(row["analysis"]) if row["analysis"] else None
    user = json.loads(row["user"] or "{}")
    t = {
        "id": row["id"],
        "title": user.get("title") or row["title"],
        "artist": user.get("artist") or row["artist"],
        "filename": row["filename"],
        "ext": (row["ext"] or "").lstrip("."),
        "youtubeId": row["youtube_id"],
        "missing": bool(row["missing"]),
        "addedAt": row["added_at"],
        "analyzed": bool(analysis) and row["analysis_version"] == ANALYSIS_VERSION,
        "analysisError": row["analysis_error"],
        "layer": user.get("layer", ""),
        "notes": user.get("notes", ""),
        "fromRekordbox": bool(user.get("rekordbox")),
        **{k: user.get(k) for k in META_FIELDS if user.get(k) not in (None, "")},
        "bass": _has_col(row, "bass_version") and row["bass_version"] == _bass_version(),
        "stems": bool(_has_col(row, "stems_gain") and row["stems_gain"]),
        "stemsGain": row["stems_gain"] if _has_col(row, "stems_gain") else None,
    }
    if plays and row["id"] in plays:
        t["plays"], t["lastPlayed"] = plays[row["id"]]
    a = analysis or {}
    t["duration"] = a.get("duration")
    t["bpm"] = user.get("bpm") or a.get("bpm")
    t["gridOffset"] = user.get("gridOffset", a.get("gridOffset"))
    t["key"] = user.get("key") or a.get("key")
    t["camelot"] = user.get("camelot") or a.get("camelot")
    t["energy"] = user.get("energy") or _relative_energy(a.get("energyScore"), cuts) or a.get("energy")
    t["entryBar"] = user.get("entryBar") or a.get("entryBar")
    t["exitBar"] = user.get("exitBar") or a.get("exitBar")
    if full:
        t["analysis"] = a
        t["cues"] = json.loads(row["cues"] or "[]")
        t["path"] = row["path"]
    return t


def list_tracks():
    with _db_lock:
        rows = db().execute("SELECT * FROM tracks WHERE missing=0 ORDER BY title COLLATE NOCASE").fetchall()
    cuts = _energy_thresholds()
    plays = _play_counts()
    return [_row_to_track(r, cuts=cuts, plays=plays) for r in rows]


def get_track(tid, full=True):
    with _db_lock:
        row = db().execute("SELECT * FROM tracks WHERE id=?", (tid,)).fetchone()
    return _row_to_track(row, full=full, cuts=_energy_thresholds(), plays=_play_counts(tid)) if row else None


# =============================================================================
# Historial de reproducciones
# =============================================================================
def _play_counts(tid=None):
    """{id: (veces, última vez)} de lo que sonó en dj-palooza."""
    q = "SELECT track_id, COUNT(*) AS n, MAX(played_at) AS last FROM history"
    with _db_lock:
        rows = db().execute(q + (" WHERE track_id=?" if tid else "") + " GROUP BY track_id", (tid,) if tid else ()).fetchall()
    return {r["track_id"]: (r["n"], r["last"]) for r in rows}


def add_play(tid, deck=None, seconds=None):
    with _db_lock:
        if not db().execute("SELECT 1 FROM tracks WHERE id=?", (tid,)).fetchone():
            return None
        db().execute("INSERT INTO history (track_id, played_at, deck, seconds) VALUES (?,?,?,?)",
                     (tid, time.time(), str(deck or '')[:2] or None, float(seconds) if seconds else None))
        db().commit()
    n, last = _play_counts(tid).get(tid, (0, None))
    return {"id": tid, "plays": n, "lastPlayed": last}


def list_history(limit=500):
    with _db_lock:
        rows = db().execute(
            "SELECT h.track_id, h.played_at, h.deck, t.title, t.artist, t.user FROM history h "
            "LEFT JOIN tracks t ON t.id = h.track_id ORDER BY h.played_at DESC, h.id DESC LIMIT ?", (int(limit),)).fetchall()
    out = []
    for r in rows:
        user = json.loads(r["user"] or "{}") if r["user"] else {}
        out.append({"trackId": r["track_id"], "playedAt": r["played_at"], "deck": r["deck"],
                    "title": user.get("title") or r["title"], "artist": user.get("artist") or r["artist"]})
    return out


def get_path(tid):
    with _db_lock:
        row = db().execute("SELECT path FROM tracks WHERE id=? AND missing=0", (tid,)).fetchone()
    return row["path"] if row else None


def get_waveform(tid):
    with _db_lock:
        row = db().execute("SELECT waveform, analysis FROM tracks WHERE id=?", (tid,)).fetchone()
    if not row or not row["waveform"]:
        return None, None
    a = json.loads(row["analysis"] or "{}")
    return bytes(row["waveform"]), a.get("wfRate")


USER_FIELDS = {"title", "artist", "layer", "notes", "bpm", "gridOffset", "key", "camelot", "energy", "entryBar", "exitBar",
               "rekordbox", "album", "genre", "year", "label", "comment", "rating", "color", "dateAdded", "rbPlayCount"}
META_FIELDS = ("album", "genre", "year", "label", "comment", "rating", "color", "dateAdded", "rbPlayCount")


def update_user(tid, fields):
    with _db_lock:
        row = db().execute("SELECT user FROM tracks WHERE id=?", (tid,)).fetchone()
        if not row:
            return None
        user = json.loads(row["user"] or "{}")
        before = {k: user.get(k) for k in BASS_DEPENDS}
        for k, v in fields.items():
            if k not in USER_FIELDS:
                continue
            if v is None or v == "":
                user.pop(k, None)
            else:
                user[k] = v
        db().execute("UPDATE tracks SET user=? WHERE id=?", (json.dumps(user), tid))
        db().commit()
        changed = any(before[k] != user.get(k) for k in BASS_DEPENDS)
    if changed and fields.get("_reanalyzeBass", True):
        analysis_queue.enqueue([tid], force=True, kind="bass")
    return get_track(tid)


# Datos de los que depende la transcripción del bajo
BASS_DEPENDS = ("bpm", "gridOffset", "camelot")


def set_cues(tid, cues):
    clean = []
    for c in cues[:16]:
        try:
            clean.append({
                "slot": int(c["slot"]),
                "time": float(c["time"]),
                "color": str(c.get("color", ""))[:16],
                "label": str(c.get("label", ""))[:40],
            })
        except (KeyError, TypeError, ValueError):
            continue
    with _db_lock:
        db().execute("UPDATE tracks SET cues=? WHERE id=?", (json.dumps(clean), tid))
        db().commit()
    return clean


# ---- Playlists ----
def list_playlists():
    with _db_lock:
        rows = db().execute("SELECT * FROM playlists ORDER BY kind, name COLLATE NOCASE").fetchall()
    return [{"id": r["id"], "name": r["name"], "kind": r["kind"],
             "trackIds": json.loads(r["track_ids"] or "[]")} for r in rows]


def save_playlist(data):
    name = (data.get("name") or "Sin nombre").strip()[:80]
    kind = data.get("kind") if data.get("kind") in ("playlist", "set") else "playlist"
    ids = [str(i) for i in (data.get("trackIds") or [])][:2000]
    now = time.time()
    with _db_lock:
        if data.get("id"):
            db().execute("UPDATE playlists SET name=?, kind=?, track_ids=?, updated=? WHERE id=?",
                         (name, kind, json.dumps(ids), now, int(data["id"])))
            pid = int(data["id"])
        else:
            cur = db().execute("INSERT INTO playlists (name, kind, track_ids, created, updated) VALUES (?,?,?,?,?)",
                               (name, kind, json.dumps(ids), now, now))
            pid = cur.lastrowid
        db().commit()
    return {"id": pid, "name": name, "kind": kind, "trackIds": ids}


def delete_playlist(pid):
    with _db_lock:
        db().execute("DELETE FROM playlists WHERE id=?", (int(pid),))
        db().commit()


# ---- Mezclas aprendidas (las graba mix-learn.js mientras mezclás a mano) ----
MIX_MAX_BYTES = 400_000


def _mix_row(r):
    try:
        data = json.loads(r["data"] or "{}")
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    data.update(id=r["id"], created=r["created"], enabled=bool(r["enabled"]))
    return data


def list_mixes():
    with _db_lock:
        rows = db().execute("SELECT * FROM mixes ORDER BY created, id").fetchall()
    return [m for m in (_mix_row(r) for r in rows) if m]


def save_mix(data):
    if not isinstance(data, dict) or not data.get("lanes"):
        raise ValueError("Mezcla sin datos")
    payload = {k: v for k, v in data.items() if k not in ("id", "created", "enabled")}
    body = json.dumps(payload, ensure_ascii=False)
    if len(body.encode("utf-8")) > MIX_MAX_BYTES:
        raise ValueError("Mezcla demasiado grande")
    now = time.time()
    with _db_lock:
        cur = db().execute("INSERT INTO mixes (created, enabled, data) VALUES (?,?,?)", (now, 1, body))
        db().commit()
        row = db().execute("SELECT * FROM mixes WHERE id=?", (cur.lastrowid,)).fetchone()
    return _mix_row(row)


def set_mix_enabled(mid, enabled):
    with _db_lock:
        cur = db().execute("UPDATE mixes SET enabled=? WHERE id=?", (1 if enabled else 0, int(mid)))
        db().commit()
    if not cur.rowcount:
        raise KeyError(f"Mezcla {mid} no existe")
    return {"id": int(mid), "enabled": bool(enabled)}


def delete_mix(mid):
    with _db_lock:
        db().execute("DELETE FROM mixes WHERE id=?", (int(mid),))
        db().commit()


# =============================================================================
# Lo que rekordbox sabía de cada tema (guardado de su XML oficial)
# =============================================================================
def _rb_keys(path):
    p = os.path.normcase(os.path.normpath(path)) if path else ""
    return p, os.path.basename(p)


def rb_store(entries):
    """Guarda (o reemplaza) los datos de rekordbox de cada archivo. Devuelve cuántos."""
    now = time.time()
    rows = []
    for e in entries:
        pk, nk = _rb_keys(e.get("path"))
        if pk:
            rows.append((pk, nk, json.dumps(e, ensure_ascii=False), now))
    with _db_lock:
        db().executemany("INSERT OR REPLACE INTO rekordbox (path_key, name_key, data, imported) VALUES (?,?,?,?)", rows)
        db().commit()
    return len(rows)


def rb_find(path):
    """Datos de rekordbox de este archivo: por ruta y, si se movió, por nombre de archivo."""
    pk, nk = _rb_keys(path)
    if not pk:
        return None
    with _db_lock:
        r = db().execute("SELECT data FROM rekordbox WHERE path_key=?", (pk,)).fetchone()
        if not r:
            r = db().execute("SELECT data FROM rekordbox WHERE name_key=? ORDER BY imported DESC LIMIT 1", (nk,)).fetchone()
    return json.loads(r["data"]) if r else None


def rb_summary():
    """Cuántos temas de rekordbox hay guardados, cuántos están en la biblioteca y en qué carpetas."""
    with _db_lock:
        rows = db().execute("SELECT path_key, data FROM rekordbox").fetchall()
        lib_paths = {os.path.normcase(r["path"]) for r in db().execute("SELECT path FROM tracks WHERE missing=0")}
    lib_names = {os.path.basename(p) for p in lib_paths}
    folders = {}
    in_lib = 0
    for r in rows:
        pk = r["path_key"]
        inside = pk in lib_paths or os.path.basename(pk) in lib_names
        in_lib += inside
        shown = os.path.dirname(json.loads(r["data"]).get("path") or pk)
        f = folders.setdefault(os.path.normcase(shown), {"path": shown, "count": 0, "inLibrary": 0})
        f["count"] += 1
        f["inLibrary"] += int(inside)
    out = sorted(folders.values(), key=lambda f: (-f["count"], f["path"]))
    for f in out:
        f["exists"] = os.path.isdir(f["path"])
    return {"stored": len(rows), "inLibrary": in_lib, "folders": out, "roots": _rb_roots(out)}


def _rb_roots(folders):
    """Agrupa las carpetas en las principales (las hijas de la carpeta común de cada disco)."""
    by_drive = {}
    for f in folders:
        by_drive.setdefault(os.path.splitdrive(f["path"])[0].lower(), []).append(f)
    groups = {}
    for fs in by_drive.values():
        try:
            common = os.path.commonpath([f["path"] for f in fs])
        except ValueError:
            common = ""
        for f in fs:
            rel = os.path.relpath(f["path"], common) if common else f["path"]
            first = rel.split(os.sep)[0]
            root = common if first in (".", "") else os.path.join(common, first)
            g = groups.setdefault(os.path.normcase(root), {"path": root, "count": 0, "inLibrary": 0})
            g["count"] += f["count"]
            g["inLibrary"] += f["inLibrary"]
    out = sorted(groups.values(), key=lambda g: (-g["count"], g["path"]))
    for g in out:
        g["exists"] = os.path.isdir(g["path"])
    return out


# =============================================================================
# Preferencias guardadas en la base (carpetas extra de música, marcas de importación)
# =============================================================================
def get_setting(key, default=None):
    with _db_lock:
        r = db().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return json.loads(r["value"]) if r else default


def set_setting(key, value):
    with _db_lock:
        db().execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)", (key, json.dumps(value)))
        db().commit()


# =============================================================================
# Decodificación
# =============================================================================
def decode_mono(path, sr=SR):
    import av
    with av.open(path) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="flt", layout="mono", rate=sr)
        chunks = []
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        raise ValueError("El archivo no tiene audio decodificable")
    return np.concatenate(chunks).astype(np.float32)


def playable_path(tid):
    """Ruta reproducible por el navegador (convierte AIFF a FLAC una sola vez)."""
    path = get_path(tid)
    if not path or not os.path.isfile(path):
        return None
    ext = os.path.splitext(path)[1].lower()
    if ext not in NEEDS_TRANSCODE:
        return path
    os.makedirs(TRANSCODE_DIR, exist_ok=True)
    out = os.path.join(TRANSCODE_DIR, tid + ".flac")
    if os.path.isfile(out) and os.path.getmtime(out) >= os.path.getmtime(path):
        return out
    import soundfile as sf
    tmp = out + ".tmp"
    with sf.SoundFile(path) as src:
        subtype = "PCM_24" if "24" in (src.subtype or "") or "32" in (src.subtype or "") else "PCM_16"
        with sf.SoundFile(tmp, "w", samplerate=src.samplerate, channels=src.channels,
                          format="FLAC", subtype=subtype) as dst:
            while True:
                block = src.read(262144, dtype="float32")
                if not len(block):
                    break
                dst.write(block)
    os.replace(tmp, out)
    return out


# =============================================================================
# Análisis
# =============================================================================
def _band_signals(y, sr):
    from scipy.signal import butter, sosfilt
    low = sosfilt(butter(4, 200, "lowpass", fs=sr, output="sos"), y)
    mid = sosfilt(butter(4, [200, 2500], "bandpass", fs=sr, output="sos"), y)
    high = sosfilt(butter(4, 2500, "highpass", fs=sr, output="sos"), y)
    return low.astype(np.float32), mid.astype(np.float32), high.astype(np.float32)


def _frame_rms(x, hop):
    n = len(x) // hop
    if n == 0:
        return np.zeros(0, dtype=np.float32)
    f = x[: n * hop].reshape(n, hop)
    return np.sqrt(np.mean(f * f, axis=1))


def _frame_peak(x, hop):
    n = len(x) // hop
    if n == 0:
        return np.zeros(0, dtype=np.float32)
    return np.max(np.abs(x[: n * hop].reshape(n, hop)), axis=1)


def compute_waveform(y, bands, sr=SR, hop=WF_HOP):
    """Bytes intercalados [pico, graves, medios, agudos] por punto, 0..255."""
    low, mid, high = bands
    peak = _frame_peak(y, hop)
    lr, mr, hr = _frame_rms(low, hop), _frame_rms(mid, hop), _frame_rms(high, hop)
    ref = np.percentile(peak, 99.5) or 1.0
    # Las bandas se escalan con referencias propias para que se vean parejas
    out = np.stack([
        peak / ref,
        lr / ((np.percentile(lr, 99.5) or 1.0) * 1.05),
        mr / ((np.percentile(mr, 99.5) or 1.0) * 1.05),
        hr / ((np.percentile(hr, 99.5) or 1.0) * 1.05),
    ], axis=1)
    out = np.clip(out, 0, 1) ** 0.8
    return (out * 255).astype(np.uint8).tobytes(), sr / hop


def _onset_env(y, sr):
    import librosa
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=ONSET_HOP)
    env = env / (np.max(env) or 1.0)
    times = np.arange(len(env)) * ONSET_HOP / sr
    return env, times


def _grid_score(env, env_t, period, phases, duration):
    k = np.arange(0, int(duration / period) + 1)
    t = phases[:, None] + k[None, :] * period
    valid = t < duration
    vals = np.interp(t, env_t, env)
    vals[~valid] = 0
    return vals.sum(axis=1) / np.maximum(valid.sum(axis=1), 1)


def detect_grid(y, sr, duration):
    """BPM constante y fase del primer beat por búsqueda sobre la envolvente de ataques."""
    env, env_t = _onset_env(y, sr)
    bpm, phase = grid_from_env(env, env_t, sr, duration)
    return bpm, phase, env, env_t


def grid_from_env(env, env_t, sr, duration):
    """La parte de detect_grid que decide con la envolvente ya calculada (sirve para medir)."""
    import librosa
    tempo, _beats = librosa.beat.beat_track(onset_envelope=env, sr=sr, hop_length=ONSET_HOP, start_bpm=124)
    bpm0 = float(np.atleast_1d(tempo)[0]) or 120.0
    while bpm0 < 85:
        bpm0 *= 2
    while bpm0 >= 170:
        bpm0 /= 2

    best = (-1, bpm0, 0.0)
    for bpm in np.arange(bpm0 - 1.5, bpm0 + 1.5, 0.02):
        period = 60.0 / bpm
        phases = np.arange(0, period, 0.004)
        scores = _grid_score(env, env_t, period, phases, duration)
        i = int(np.argmax(scores))
        if scores[i] > best[0]:
            best = (float(scores[i]), float(bpm), float(phases[i]))

    score, bpm, phase = best
    # BPM entero si explica igual de bien (la mayoría de la música electrónica)
    rb = round(bpm)
    if abs(bpm - rb) < 0.08:
        period = 60.0 / rb
        phases = np.arange(0, period, 0.002)
        sc = _grid_score(env, env_t, period, phases, duration)
        i = int(np.argmax(sc))
        if sc[i] >= score * 0.985:
            bpm, phase, score = float(rb), float(phases[i]), float(sc[i])

    # Ajuste fino de fase al milisegundo
    period = 60.0 / bpm
    fine = np.arange(phase - 0.006, phase + 0.006, 0.001)
    sc = _grid_score(env, env_t, period, fine, duration)
    phase = float(fine[int(np.argmax(sc))]) % period
    return bpm, phase


def kick_onsets(y, sr):
    """Ataques fuertes en la banda del bombo (segundos)."""
    import librosa
    from scipy.signal import butter, sosfilt
    low = sosfilt(butter(4, 150, "lowpass", fs=sr, output="sos"), y).astype(np.float32)
    env = librosa.onset.onset_strength(y=low, sr=sr, hop_length=128, n_mels=32, fmax=400)
    on = librosa.onset.onset_detect(onset_envelope=env, sr=sr, hop_length=128, units="time", backtrack=False)
    if not len(on):
        return on
    strength = env[np.clip(librosa.time_to_frames(on, sr=sr, hop_length=128), 0, len(env) - 1)]
    return on[strength > np.percentile(strength, 40)]


def kick_alignment(onsets, bpm, offset):
    """Fracción de golpes de bombo a menos de 30 ms de un beat del grid."""
    if onsets is None or not len(onsets) or not bpm:
        return 0.0
    beat = 60.0 / bpm
    d = ((np.asarray(onsets) - offset + beat / 2) % beat) - beat / 2
    return float(np.mean(np.abs(d) < 0.03))


def fix_offbeat(bpm, phase, y, sr):
    """Si el grid quedó en el contratiempo (hi-hats, bajo sincopado), lo pasa al bombo."""
    return offbeat_from_onsets(bpm, phase, kick_onsets(y, sr))


def offbeat_from_onsets(bpm, phase, on):
    period = 60.0 / bpm
    here = kick_alignment(on, bpm, phase)
    half = (phase + period / 2) % period
    there = kick_alignment(on, bpm, half)
    if there >= 0.3 and there > here + 0.1:
        return half
    return phase


def detect_downbeat(bpm, phase, low, sr, duration, rms_frames, rms_rate):
    """Elige cuál de los 4 beats del compás es el '1'."""
    return downbeat_from_rms(bpm, phase, _frame_rms(low, ONSET_HOP), sr, duration, rms_frames, rms_rate)


def downbeat_from_rms(bpm, phase, lr, sr, duration, rms_frames, rms_rate):
    period = 60.0 / bpm
    beats = phase + np.arange(0, int((duration - phase) / period) + 1) * period
    if len(beats) < 8:
        return phase

    # Evidencia 1: cambios de energía en graves (entradas de bajo/bombo y cambios de frase)
    lt = np.arange(len(lr)) * ONSET_HOP / sr
    flux = np.maximum(0, np.diff(lr, prepend=lr[:1]))
    at = np.interp(beats, lt, flux)
    # Energía por beat para detectar cambios entre compases
    e = np.interp(beats, np.arange(len(rms_frames)) / rms_rate, rms_frames)
    change = np.abs(np.diff(e, prepend=e[:1]))
    evidence = np.zeros(4)
    for j in range(4):
        evidence[j] = at[j::4].mean() + 1.5 * change[j::4].mean()

    # Evidencia 2: la música suele empezar en un "1"
    thr = 0.2 * np.median(e[e > 0]) if np.any(e > 0) else 0
    strong = np.nonzero(e > thr)[0]
    start_phase = int(strong[0] % 4) if len(strong) else int(np.argmax(evidence))

    j = start_phase
    if evidence.max() > evidence[start_phase] * 1.35:
        j = int(np.argmax(evidence))
    first = beats[j]
    while first - 4 * period >= -0.02:
        first -= 4 * period
    return max(0.0, float(first)) if first > -0.02 else float(first + 4 * period)


# -----------------------------------------------------------------------------
# Grilla v2 (medida contra rekordbox con tools/eval_analysis.py, ver docs/CONTEXTO.md)
# -----------------------------------------------------------------------------
# s: cuánto después del beat se mira la energía para elegir el 1. Se probó 15 ms (la energía del golpe
# sube un poco después del ataque) y 0 acertó igual o mejor en las dos carpetas medidas.
DOWNBEAT_LAG = 0.0
DOWNBEAT_WEIGHTS = {'flux': 1.0, 'change': 1.5, 'harm': 2.0, 'jumps': 2.0, 'start': 1.0}


def kick_env(y, sr):
    """Envolvente de ataques del bombo (graves), a la misma resolución que _onset_env."""
    import librosa
    from scipy.signal import butter, sosfilt
    sub = sosfilt(butter(4, 150, "lowpass", fs=sr, output="sos"), y).astype(np.float32)
    env = librosa.onset.onset_strength(y=sub, sr=sr, hop_length=ONSET_HOP, n_mels=32, fmax=400)
    return env / (np.max(env) or 1.0)


def _mean_at(env, sr, period, phase, duration):
    t = phase + np.arange(0, int(duration / period) + 1) * period
    t = t[t < duration]
    return float(np.interp(t, np.arange(len(env)) * ONSET_HOP / sr, env).mean()) if len(t) else 0.0


def offbeat_from_kick_env(bpm, phase, kenv, sr, duration):
    """Grilla en el contratiempo: el bombo pega más fuerte medio beat después → se corre."""
    period = 60.0 / bpm
    half = (phase + period / 2) % period
    return half if _mean_at(kenv, sr, period, half, duration) > _mean_at(kenv, sr, period, phase, duration) else phase


def _norm4(v):
    v = np.asarray(v, dtype=float)
    s = v.sum()
    return v / s if s > 0 else np.full(4, 0.25)


def downbeat_evidence(bpm, phase, lr, sr, duration, rms_frames, rms_rate, chroma=None, chroma_t0=0.0,
                      chroma_hop=2048, lag=DOWNBEAT_LAG):
    """Para cada uno de los 4 beats del compás, cuánto parece el 1 según varias pistas."""
    period = 60.0 / bpm
    beats = phase + np.arange(0, int((duration - phase) / period) + 1) * period
    if len(beats) < 8:
        return None, beats
    tb = beats + lag
    lt = np.arange(len(lr)) * ONSET_HOP / sr
    flux = np.maximum(0, np.diff(lr, prepend=lr[:1]))
    at = np.interp(tb, lt, flux)
    e = np.interp(tb, np.arange(len(rms_frames)) / rms_rate, rms_frames)
    change = np.abs(np.diff(e, prepend=e[:1]))
    ev = {'flux': np.array([at[j::4].mean() for j in range(4)]),
          'change': np.array([change[j::4].mean() for j in range(4)]),
          'harm': np.zeros(4), 'jumps': np.zeros(4), 'start': np.zeros(4)}
    # Cambios de acorde: entre beats, el croma cambia más al llegar al 1
    if chroma is not None and chroma.shape[1] > 8:
        ct = chroma_t0 + np.arange(chroma.shape[1]) * chroma_hop / sr
        idx = np.nonzero((beats >= ct[0]) & (beats <= ct[-1]))[0]
        if len(idx) > 16:
            cols = np.searchsorted(ct, beats[idx])
            cs = np.array([chroma[:, a:max(b, a + 1)].mean(axis=1) for a, b in zip(cols[:-1], cols[1:])]).T
            cs = cs / (np.linalg.norm(cs, axis=0, keepdims=True) + 1e-9)
            nov = np.concatenate([[0], 1 - np.sum(cs[:, 1:] * cs[:, :-1], axis=0)])
            ev['harm'] = np.array([nov[(j - idx[0]) % 4::4].mean() for j in range(4)])
    # Entradas fuertes (drops, subidas): cada una vota por el beat donde pega
    win = 4
    rise = np.array([e[i:i + win].mean() - e[i - win:i].mean() if i >= win else 0.0 for i in range(len(e))])
    for i in np.argsort(rise)[-6:]:
        if rise[i] > 0:
            ev['jumps'][i % 4] += rise[i]
    # La música suele empezar en un 1
    thr = 0.2 * np.median(e[e > 0]) if np.any(e > 0) else 0
    strong = np.nonzero(e > thr)[0]
    if len(strong):
        ev['start'][strong[0] % 4] = 1.0
    return ev, beats


def downbeat_from_evidence(ev, beats, period, weights=None):
    if ev is None:
        return float(beats[0]) if len(beats) else 0.0
    w = weights or DOWNBEAT_WEIGHTS
    score = sum(w[k] * _norm4(ev[k]) for k in w)
    j = int(np.argmax(score))
    return float(beats[j] % (4 * period))


def detect_key(y, sr):
    return key_from_chroma(key_chroma(y, sr))


def key_chroma(y, sr):
    import librosa
    # Hasta 4 minutos desde el centro del tema: suficiente y más rápido
    max_len = sr * 240
    if len(y) > max_len:
        start = (len(y) - max_len) // 2
        y = y[start:start + max_len]
    return librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=2048)


def key_from_chroma(chroma):
    vals = chroma.sum(axis=1)
    best = (-2, 0, False)
    for i in range(12):
        cmaj = np.corrcoef(vals, np.roll(KS_MAJOR, i))[0, 1]
        cmin = np.corrcoef(vals, np.roll(KS_MINOR, i))[0, 1]
        if cmaj > best[0]:
            best = (cmaj, i, False)
        if cmin > best[0]:
            best = (cmin, i, True)
    _, i, minor = best
    name = PITCHES[i] + ("m" if minor else "")
    camelot = CAMELOT_MINOR[i] if minor else CAMELOT_MAJOR[i]
    return name, camelot, float(best[0])


def detect_energy(y, bands, env, duration):
    low, mid, high = bands
    # Usa la parte central (evita intro y outro)
    a, b = int(len(y) * 0.2), int(len(y) * 0.85)
    seg = y[a:b] if b - a > SR * 10 else y
    rms_db = 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-9)
    hi_ratio = np.sqrt(np.mean(high[a:b] ** 2)) / (np.sqrt(np.mean(seg ** 2)) + 1e-9)
    onset_rate = float(np.sum(env > 0.3)) / max(duration, 1) * (ONSET_HOP / SR) * 100
    norm = lambda v, lo, hi: float(np.clip((v - lo) / (hi - lo), 0, 1))
    score = 0.55 * norm(rms_db, -22, -8) + 0.25 * norm(hi_ratio, 0.08, 0.35) + 0.2 * norm(onset_rate, 2, 12)
    return int(np.clip(round(1 + score * 4), 1, 5)), round(score, 3)


def suggest_entry_exit(grid_offset, bpm, duration, rms_frames, rms_rate):
    bar_len = 240.0 / bpm
    n_bars = int((duration - grid_offset) / bar_len)
    if n_bars < 8:
        return 1, max(1, n_bars)
    t = np.arange(len(rms_frames)) / rms_rate
    bar_e = np.array([
        rms_frames[(t >= grid_offset + i * bar_len) & (t < grid_offset + (i + 1) * bar_len)].mean()
        if np.any((t >= grid_offset + i * bar_len) & (t < grid_offset + (i + 1) * bar_len)) else 0
        for i in range(n_bars)
    ])
    med = np.median(bar_e[bar_e > 0]) if np.any(bar_e > 0) else 0
    entry = 1
    for i, e in enumerate(bar_e):
        if e > 0.15 * med:
            entry = i + 1
            break
    # Salida: último compás con energía plena, redondeado hacia abajo a frase de 8 compases
    exit_bar = n_bars
    for i in range(n_bars - 1, -1, -1):
        if bar_e[i] >= 0.6 * med:
            exit_bar = i + 1
            break
    exit_bar = entry + max(16, ((exit_bar - entry) // 8) * 8)
    exit_bar = min(exit_bar, n_bars + 1)
    return int(entry), int(exit_bar)


def analyze_file(path):
    t0 = time.time()
    y = decode_mono(path, SR)
    duration = len(y) / SR
    bands = _band_signals(y, SR)
    waveform, wf_rate = compute_waveform(y, bands)

    bpm, phase, env, env_t = detect_grid(y, SR, duration)
    # Grilla v2: el medio beat lo decide el bombo; el 1, varias pistas (graves, acordes, entradas)
    phase = offbeat_from_kick_env(bpm, phase, kick_env(y, SR), SR, duration)
    rms_rate = SR / ONSET_HOP
    rms = _frame_rms(bands[0] + bands[1], ONSET_HOP)
    chroma = key_chroma(y, SR)
    max_len = SR * 240
    chroma_t0 = ((len(y) - max_len) // 2) / SR if len(y) > max_len else 0.0
    ev, beats = downbeat_evidence(bpm, phase, _frame_rms(bands[0], ONSET_HOP), SR, duration, rms, rms_rate,
                                  chroma, chroma_t0)
    grid_offset = (downbeat_from_evidence(ev, beats, 60.0 / bpm) - GRID_LAG) % (240.0 / bpm)
    key, camelot, key_conf = key_from_chroma(chroma)
    energy, energy_score = detect_energy(y, bands, env, duration)
    entry_bar, exit_bar = suggest_entry_exit(grid_offset, bpm, duration, rms, rms_rate)

    return {
        "duration": round(duration, 3),
        "bpm": round(bpm, 2),
        "gridOffset": round(grid_offset, 4),
        "gridMethod": GRID_METHOD,
        "key": key,
        "camelot": camelot,
        "keyConfidence": round(key_conf, 3),
        "energy": energy,
        "energyScore": energy_score,
        "entryBar": entry_bar,
        "exitBar": exit_bar,
        "wfRate": wf_rate,
        "analysisSeconds": round(time.time() - t0, 2),
    }, waveform


def analyze_track(tid, force=False):
    with _db_lock:
        row = db().execute("SELECT path, analysis_version FROM tracks WHERE id=?", (tid,)).fetchone()
    if not row:
        raise KeyError(f"Tema {tid} no está en la biblioteca")
    if not force and row["analysis_version"] == ANALYSIS_VERSION:
        return get_track(tid)
    try:
        analysis, waveform = analyze_file(row["path"])
        with _db_lock:
            db().execute("UPDATE tracks SET analysis=?, waveform=?, analysis_version=?, analysis_error=NULL WHERE id=?",
                         (json.dumps(analysis), sqlite3.Binary(waveform), ANALYSIS_VERSION, tid))
            db().commit()
    except Exception as e:
        with _db_lock:
            db().execute("UPDATE tracks SET analysis_error=? WHERE id=?", (f"{type(e).__name__}: {e}", tid))
            db().commit()
        raise
    return get_track(tid)


# =============================================================================
# Bajo: separación (stems) y transcripción
# =============================================================================
def effective_grid(tid):
    """BPM, desplazamiento del grid y Camelot vigentes (con correcciones del usuario)."""
    t = get_track(tid, full=False)
    if not t or not t.get("bpm"):
        return None
    return float(t["bpm"]), float(t.get("gridOffset") or 0.0), t.get("camelot")


def analyze_bass_track(tid, force=False):
    import bass
    with _db_lock:
        row = db().execute("SELECT path, analysis_version, bass_version, stems_gain FROM tracks WHERE id=?",
                           (tid,)).fetchone()
    if not row:
        raise KeyError(f"Tema {tid} no está en la biblioteca")
    if row["analysis_version"] != ANALYSIS_VERSION:
        raise ValueError("Primero hay que analizar el tema (BPM y beatgrid)")
    if not force and row["bass_version"] == bass.BASS_VERSION:
        return get_bass(tid)
    grid = effective_grid(tid)
    if not grid:
        raise ValueError("El tema no tiene beatgrid")
    bpm, offset, camelot = grid
    # Los stems no dependen del grid ni de la tonalidad: se reutilizan si ya existen
    want_stems = not (row["stems_gain"] and os.path.isfile(bass.stems_path(tid)))
    try:
        data = bass.analyze(row["path"], tid, bpm, offset, camelot, want_stems=want_stems)
        if not want_stems:
            data["stems"] = {"gain": row["stems_gain"], "channels": 4}
        gain = (data.get("stems") or {}).get("gain")
        with _db_lock:
            db().execute("UPDATE tracks SET bass=?, bass_version=?, bass_error=NULL, stems_gain=? WHERE id=?",
                         (json.dumps(data, separators=(",", ":")), bass.BASS_VERSION, gain, tid))
            db().commit()
    except Exception as e:
        with _db_lock:
            db().execute("UPDATE tracks SET bass_error=? WHERE id=?", (f"{type(e).__name__}: {e}", tid))
            db().commit()
        raise
    return get_bass(tid)


def get_bass(tid):
    import bass
    with _db_lock:
        row = db().execute("SELECT bass, bass_version, bass_error, stems_gain FROM tracks WHERE id=?", (tid,)).fetchone()
    if not row:
        return None
    data = json.loads(row["bass"]) if row["bass"] else None
    stems_ok = bool(row["stems_gain"]) and os.path.isfile(bass.stems_path(tid))
    return {
        "id": tid,
        "ready": bool(data) and row["bass_version"] == bass.BASS_VERSION,
        "error": row["bass_error"],
        "stems": {"url": f"stems/{tid}.ogg", "gain": row["stems_gain"]} if stems_ok else None,
        "data": data,
    }


def stems_file(tid):
    import bass
    p = bass.stems_path(tid)
    return p if os.path.isfile(p) else None


def csv_key(name, camelot):
    """Formato de tonalidad del setlist.csv: 'Am (8m)' / 'C (8d)'."""
    if not name or not camelot:
        return ""
    return f"{name} ({camelot.replace('A', 'm').replace('B', 'd')})"


# =============================================================================
# Cola de análisis en segundo plano (prioridad baja para no molestar al audio)
# =============================================================================
def _lower_thread_priority():
    if os.name != "nt":
        return
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        k32.SetThreadPriority(k32.GetCurrentThread(), -2)  # THREAD_PRIORITY_LOWEST
    except Exception:
        pass


class AnalysisQueue:
    """Tareas: ('full', id) = BPM/grid/tonalidad/forma de onda; ('bass', id) = stems + tablatura."""

    def __init__(self):
        self.lock = threading.Lock()
        self.pending = []   # [tid, kind, force]
        self.status = {"running": False, "current": None, "kind": None, "done": 0, "total": 0, "errors": []}
        self.thread = None
        self.paused = False

    def enqueue(self, ids, force=False, kind="full", front=False):
        with self.lock:
            for i in ids:
                item = next((p for p in self.pending if p[0] == i and p[1] == kind), None)
                if item:
                    item[2] = item[2] or force
                    if front:
                        self.pending.remove(item)
                        self.pending.insert(0, item)
                    continue
                if front:
                    self.pending.insert(0, [i, kind, force])
                else:
                    self.pending.append([i, kind, force])
            self.status["total"] = self.status["done"] + len(self.pending)
            if not self.thread or not self.thread.is_alive():
                self.thread = threading.Thread(target=self._run, daemon=True)
                self.thread.start()
        return self.get_status()

    def enqueue_unanalyzed(self, priority_ids=None):
        import bass
        with _db_lock:
            full = [r["id"] for r in db().execute(
                "SELECT id FROM tracks WHERE missing=0 AND analysis_version<>?", (ANALYSIS_VERSION,)).fetchall()]
            todo_bass = [r["id"] for r in db().execute(
                "SELECT id FROM tracks WHERE missing=0 AND analysis_version=? AND COALESCE(bass_version,0)<>? "
                "AND bass_error IS NULL", (ANALYSIS_VERSION, bass.BASS_VERSION)).fetchall()]
        if priority_ids:
            rank = {tid: i for i, tid in enumerate(priority_ids)}
            todo_bass.sort(key=lambda t: rank.get(t, len(rank)))
            full.sort(key=lambda t: rank.get(t, len(rank)))
        if full:
            self.enqueue(full)
        if todo_bass:
            self.enqueue(todo_bass, kind="bass")
        return self.get_status()

    def counts(self):
        with self.lock:
            return {
                "full": sum(1 for p in self.pending if p[1] == "full"),
                "bass": sum(1 for p in self.pending if p[1] == "bass"),
            }

    def get_status(self):
        with self.lock:
            s = dict(self.status)
            s["pending"] = len(self.pending)
            s["pendingBass"] = sum(1 for p in self.pending if p[1] == "bass")
            s["pendingFull"] = sum(1 for p in self.pending if p[1] == "full")
            s["paused"] = self.paused
            s["errors"] = list(self.status["errors"][-10:])
            return s

    def set_paused(self, paused):
        self.paused = bool(paused)
        return self.get_status()

    def _run(self):
        _lower_thread_priority()
        with self.lock:
            self.status["running"] = True
        while True:
            # En pausa (por ejemplo mientras se toca en vivo) no se arrancan tareas nuevas
            while self.paused:
                time.sleep(0.5)
            with self.lock:
                if not self.pending:
                    self.status.update(running=False, current=None, kind=None, done=0, total=0)
                    self.thread = None  # así un enqueue que llegue ahora arranca otro hilo
                    return
                # el análisis completo va antes: la tablatura lo necesita
                idx = next((i for i, p in enumerate(self.pending) if p[1] == "full"), 0)
                tid, kind, force = self.pending.pop(idx)
                self.status["current"] = tid
                self.status["kind"] = kind
            try:
                if kind == "full":
                    analyze_track(tid, force=force)
                    print(f"[análisis] OK {tid}")
                    self.enqueue([tid], force=True, kind="bass")
                else:
                    analyze_bass_track(tid, force=force)
                    print(f"[bajo] OK {tid}")
            except Exception as e:
                traceback.print_exc()
                with self.lock:
                    self.status["errors"].append({"id": tid, "kind": kind, "error": str(e)})
            with self.lock:
                self.status["done"] += 1


analysis_queue = AnalysisQueue()
