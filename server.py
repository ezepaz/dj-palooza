import os

# El análisis corre en segundo plano mientras se toca: un solo hilo de BLAS/OpenMP
# (a prioridad baja) para que el audio del navegador nunca se quede sin CPU.
for _var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMBA_NUM_THREADS"):
    os.environ.setdefault(_var, "1")

import http.server
import socketserver
import urllib.parse
import json
import csv
import re
import mimetypes

import library
import rekordbox_xml
import set_builder

PORT = int(os.environ.get("DJ_PALOOZA_PORT", "8000"))

# -----------------------------------------------------------------------------
# Biblioteca de audio local
# Carpetas donde buscar los temas. Se pueden cambiar con la variable de entorno
# DJ_PALOOZA_MUSIC (varias carpetas separadas por ';' en Windows).
# Los temas con el ID de YouTube entre corchetes en el nombre, por ejemplo
# "05_Tr01_U R [2L_gp-q0468].m4a", se enlazan solos con el setlist.
# -----------------------------------------------------------------------------
DEFAULT_MUSIC_DIRS = [os.path.join(os.path.expanduser("~"), "Music", "dj-palooza")]
MUSIC_DIRS = [d for d in os.environ.get("DJ_PALOOZA_MUSIC", "").split(os.pathsep) if d] or DEFAULT_MUSIC_DIRS


def music_dirs():
    """Las carpetas de siempre más las que el usuario agregó desde la biblioteca (por ejemplo las de rekordbox)."""
    extra = library.get_setting('musicDirsExtra', []) or []
    seen = {os.path.normcase(os.path.normpath(d)) for d in MUSIC_DIRS}
    return MUSIC_DIRS + [d for d in extra if os.path.normcase(os.path.normpath(d)) not in seen]

mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("audio/flac", ".flac")
mimetypes.add_type("audio/webm", ".webm")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/ogg", ".opus")
mimetypes.add_type("audio/wav", ".wav")

SETLIST_HEADER_ID = "ID Biblioteca"


def find_audio_file(request_path):
    """Resuelve /audio/<id>.<ext> (ruta original de dj-palooza) a un archivo reproducible."""
    name = os.path.basename(urllib.parse.unquote(request_path))
    local = os.path.join(os.getcwd(), "audio", name)
    if os.path.isfile(local):
        return local
    tid = os.path.splitext(name)[0]
    try:
        return library.playable_path(tid)
    except Exception as e:
        print(f"[audio] no se pudo preparar {tid}: {e}")
        return None


class DJPaloozaHandler(http.server.SimpleHTTPRequestHandler):
    # Tipos fijos: en Windows el registro a veces sirve .js como text/plain y el
    # navegador rechaza el AudioWorklet del looper
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
        '.woff2': 'font/woff2', '.csv': 'text/csv', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        super().end_headers()

    def log_message(self, fmt, *args):
        # Sin ruido por cada pedido de audio/API; los errores se siguen mostrando
        if args and isinstance(args[0], str) and (args[0].startswith(('GET /media/', 'GET /audio/', 'HEAD /audio/', 'GET /api/', 'GET /stems/', 'HEAD /stems/'))):
            return
        super().log_message(fmt, *args)

    # ------------------------------------------------------------------ helpers
    def _json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get('Content-Length', 0) or 0)
        if not length:
            return {}
        return json.loads(self.rfile.read(length).decode('utf-8'))

    def _route(self):
        parsed = urllib.parse.urlparse(self.path)
        return parsed.path, urllib.parse.parse_qs(parsed.query)

    # ---------------------------------------------------------------------- GET
    def do_GET(self):
        path, query = self._route()
        if path.startswith('/audio/'):
            return self._serve_file(find_audio_file(path), head_only=False)
        if path.startswith('/media/'):
            tid = path[len('/media/'):].split('/')[0]
            return self._serve_file(self._playable(tid), head_only=False)
        if path.startswith('/stems/'):
            return self._serve_file(self._stems(path), head_only=False)
        if path.startswith('/api/'):
            try:
                return self._api_get(path, query)
            except Exception as e:
                return self._json({'error': str(e)}, 500)
        return super().do_GET()

    def do_HEAD(self):
        path, _ = self._route()
        if path.startswith('/audio/'):
            return self._serve_file(find_audio_file(path), head_only=True)
        if path.startswith('/media/'):
            return self._serve_file(self._playable(path[len('/media/'):].split('/')[0]), head_only=True)
        if path.startswith('/stems/'):
            return self._serve_file(self._stems(path), head_only=True)
        return super().do_HEAD()

    def _stems(self, path):
        m = re.match(r'^/stems/([A-Za-z0-9_-]+)\.ogg$', path)
        return library.stems_file(m.group(1)) if m else None

    def _playable(self, tid):
        try:
            return library.playable_path(tid)
        except Exception as e:
            print(f"[media] no se pudo preparar {tid}: {e}")
            return None

    def _api_get(self, path, query):
        if path == '/api/library':
            return self._json({'tracks': library.list_tracks(), 'musicDirs': music_dirs()})
        if path == '/api/playlists':
            return self._json({'playlists': library.list_playlists()})
        if path == '/api/mixes':
            return self._json({'mixes': library.list_mixes()})
        if path == '/api/history':
            return self._json({'history': library.list_history()})
        if path == '/api/analyze/status':
            return self._json(library.analysis_queue.get_status())
        if path == '/api/rekordbox/status':
            # Lo guardado de rekordbox: cuántos temas, cuántos ya están en la biblioteca y en qué carpetas
            return self._json(dict(library.rb_summary(), xml=library.get_setting('rekordboxXmlInfo'),
                                   musicDirs=music_dirs(), extraDirs=library.get_setting('musicDirsExtra', []) or []))
        if path == '/api/rekordbox/export':
            ids = [i for i in (query.get('playlists', [''])[0] or '').split(',') if i]
            body = rekordbox_xml.export_xml(ids or None).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/xml; charset=utf-8')
            self.send_header('Content-Disposition', 'attachment; filename="dj-palooza-rekordbox.xml"')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        m = re.match(r'^/api/track/([A-Za-z0-9_-]+)(/waveform|/bass)?$', path)
        if m:
            tid = m.group(1)
            if m.group(2) == '/bass':
                b = library.get_bass(tid)
                if b is None:
                    return self._json({'error': 'No existe'}, 404)
                return self._json(b)
            if m.group(2):
                data, rate = library.get_waveform(tid)
                if data is None:
                    return self._json({'error': 'Sin análisis'}, 404)
                self.send_response(200)
                self.send_header('Content-Type', 'application/octet-stream')
                self.send_header('Content-Length', str(len(data)))
                self.send_header('X-Waveform-Rate', str(rate))
                self.send_header('Access-Control-Expose-Headers', 'X-Waveform-Rate')
                self.end_headers()
                self.wfile.write(data)
                return
            track = library.get_track(tid)
            if not track:
                return self._json({'error': 'No existe'}, 404)
            track.pop('path', None)
            return self._json(track)
        return self._json({'error': 'Ruta desconocida'}, 404)

    # --------------------------------------------------------------------- POST
    def do_POST(self):
        path, _ = self._route()
        if path.startswith('/api/'):
            try:
                return self._api_post(path, self._read_json())
            except KeyError as e:
                return self._json({'error': str(e)}, 404)
            except Exception as e:
                return self._json({'error': str(e)}, 500)

        if path == '/save_setlist':
            try:
                self._save_setlist(self._read_json())
                return self._json({'status': 'success'})
            except Exception as e:
                return self._json({'status': 'error', 'error': str(e)}, 500)

        if path == '/analyze_track':
            # Compatibilidad con el botón "ANALIZAR PISTA (IA)": usa el analizador nuevo
            try:
                data = self._read_json()
                tid = data.get('libraryId') or data.get('youtubeId')
                if not tid or not library.get_path(tid):
                    raise Exception("No se encontró el archivo de audio local de este tema.")
                t = library.analyze_track(tid, force=True)
                library.analysis_queue.enqueue([tid], force=True, kind='bass', front=True)
                return self._json({
                    'bpm': round(t['bpm']) if t.get('bpm') else None,
                    'bpmExact': t.get('bpm'),
                    'key': library.csv_key(t.get('key'), t.get('camelot')),
                    'libraryId': tid,
                })
            except Exception as e:
                return self._json({'error': str(e)}, 500)

        self.send_response(404)
        self.end_headers()

    def _api_post(self, path, data):
        if path == '/api/library/scan':
            result = library.scan(music_dirs())
            result['rekordbox'] = rekordbox_xml.apply_stored(result.get('addedIds'))
            if data.get('analyze', True):
                library.analysis_queue.enqueue_unanalyzed()
            return self._json(result)
        if path == '/api/library/folders':
            # Agregar o sacar carpetas de música (las de siempre no se pueden sacar)
            extra = [d for d in (library.get_setting('musicDirsExtra', []) or [])]
            norm = lambda d: os.path.normcase(os.path.normpath(d))
            for d in data.get('add') or []:
                d = os.path.normpath(str(d))
                if not os.path.isdir(d):
                    raise ValueError(f'No existe la carpeta {d}')
                if norm(d) not in {norm(x) for x in extra + MUSIC_DIRS}:
                    extra.append(d)
            gone = {norm(d) for d in data.get('remove') or []}
            extra = [d for d in extra if norm(d) not in gone]
            library.set_setting('musicDirsExtra', extra)
            result = library.scan(music_dirs())
            result['rekordbox'] = rekordbox_xml.apply_stored(result.get('addedIds'))
            library.analysis_queue.enqueue_unanalyzed()
            return self._json(dict(result, musicDirs=music_dirs(), extraDirs=extra))
        if path == '/api/history':
            r = library.add_play(str(data.get('trackId') or ''), data.get('deck'), data.get('seconds'))
            if not r:
                raise KeyError('Tema no existe')
            return self._json(r)
        if path == '/api/analyze':
            ids = data.get('ids')
            if ids:
                return self._json(library.analysis_queue.enqueue(ids, force=bool(data.get('force'))))
            return self._json(library.analysis_queue.enqueue_unanalyzed())
        if path == '/api/bass':
            # Tablatura + stems; 'front' adelanta los temas que están por sonar
            ids = data.get('ids') or []
            return self._json(library.analysis_queue.enqueue(ids, force=bool(data.get('force')),
                                                             kind='bass', front=bool(data.get('front'))))
        if path == '/api/analyze/pause':
            return self._json(library.analysis_queue.set_paused(bool(data.get('paused'))))
        if path == '/api/playlists':
            return self._json(library.save_playlist(data))
        if path == '/api/playlists/delete':
            library.delete_playlist(data['id'])
            return self._json({'ok': True})
        # Mezclas aprendidas: el piloto repite las que hiciste a mano
        if path == '/api/mixes':
            return self._json(library.save_mix(data))
        if path == '/api/mixes/update':
            return self._json(library.set_mix_enabled(data['id'], bool(data.get('enabled', True))))
        if path == '/api/mixes/delete':
            library.delete_mix(data['id'])
            return self._json({'ok': True})
        if path == '/api/rekordbox/import':
            if not data.get('xml'):
                raise ValueError('Falta el contenido del XML')
            return self._json(rekordbox_xml.import_xml(data['xml'], data.get('options') or {}))
        if path == '/api/rekordbox/revert':
            return self._json({'reverted': rekordbox_xml.revert_import()})
        if path == '/api/build_set':
            tracks = data.get('tracks') or []
            result = set_builder.build_set(
                tracks,
                first_id=data.get('firstId'),
                last_id=data.get('lastId'),
                max_bpm_jump=float(data.get('maxBpmJump', 3)),
                harmonic=bool(data.get('harmonic', True)),
                time_limit=min(15.0, float(data.get('timeLimit', 4))),
            )
            return self._json(result)
        m = re.match(r'^/api/track/([A-Za-z0-9_-]+)(/cues)?$', path)
        if m:
            tid = m.group(1)
            if m.group(2):
                return self._json({'cues': library.set_cues(tid, data.get('cues') or [])})
            t = library.update_user(tid, data)
            if not t:
                raise KeyError(f'Tema {tid} no existe')
            t.pop('path', None)
            return self._json(t)
        return self._json({'error': 'Ruta desconocida'}, 404)

    # ------------------------------------------------------- archivos con rangos
    def _serve_file(self, path, head_only):
        if not path or not os.path.isfile(path):
            self.send_error(404, "Audio no encontrado")
            return
        size = os.path.getsize(path)
        ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        start, end = 0, size - 1
        status = 200
        rng = self.headers.get('Range')
        if rng:
            m = re.match(r'bytes=(\d*)-(\d*)$', rng.strip())
            if not m or (m.group(1) == '' and m.group(2) == ''):
                return self._range_error(size)
            if m.group(1) == '':
                start = max(0, size - int(m.group(2)))
            else:
                start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
            if start > end or start >= size:
                return self._range_error(size)
            status = 206

        length = end - start + 1
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(length))
        if status == 206:
            self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.end_headers()
        if head_only:
            return
        try:
            with open(path, 'rb') as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(256 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # el navegador cortó la descarga al saltar dentro del tema

    def _range_error(self, size):
        self.send_response(416)
        self.send_header('Content-Range', f'bytes */{size}')
        self.end_headers()

    # ----------------------------------------------------------------- setlist
    def _save_setlist(self, updated_data):
        with open("setlist.csv", "r", encoding="utf-8") as f:
            lines = f.read().splitlines()

        reader = csv.reader(lines)
        header = next(reader)
        # Columna extra para enlazar cada tema con su archivo de la biblioteca
        header = header[:9] + [SETLIST_HEADER_ID]

        new_rows = [header]
        for row in updated_data:
            new_rows.append([
                row.get('title', ''),
                row.get('artist', ''),
                row.get('layer', ''),
                row.get('energy', ''),
                row.get('bpm', ''),
                row.get('key', ''),
                row.get('entryBar', ''),
                row.get('exitBar', ''),
                row.get('intro', ''),
                row.get('libraryId') or row.get('youtubeId') or ''
            ])

        with open("setlist.csv", "w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerows(new_rows)


def setlist_ids():
    """IDs de la biblioteca en el orden del setlist (para analizar primero lo que se va a tocar)."""
    try:
        with open("setlist.csv", encoding="utf-8") as f:
            rows = list(csv.reader(f))
    except OSError:
        return []
    return [r[9] for r in rows[1:] if len(r) > 9 and r[9]]


class ThreadingSimpleServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    allow_reuse_address = True
    # La página pide muchas cosas a la vez al cargar (audio, stems, API): con la cola de 5 por
    # defecto, Windows rechaza conexiones cuando se llena
    request_queue_size = 64


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    summary = library.scan(music_dirs())
    # rekordbox: si hay un XML nuevo en la carpeta de la app, se guarda todo lo que trae
    try:
        cap = rekordbox_xml.capture_on_start()
        if cap:
            print(f"rekordbox: guardados los datos de {cap['stored']} temas de {cap['file']} "
                  f"(metadatos nuevos en {cap['meta']} de la biblioteca; {cap['factory']} archivos de fábrica ignorados)")
        fx = rekordbox_xml.fix_timeline()
        if fx['fixed']:
            print(f"rekordbox: {fx['fixed']} temas M4A pasados al audio de la app (grilla y {fx['cues']} cues "
                  f"corridos lo que el codificador agrega al principio)")
        rb = rekordbox_xml.apply_stored(summary.get('addedIds'))
        if rb.get('applied'):
            print(f"rekordbox: {rb['applied']} temas nuevos entraron con su grilla, tonalidad y cues")
    except Exception as e:
        print(f"[rekordbox] no se pudo leer el XML: {e}")
    print(f"Biblioteca: {summary['total']} temas en {', '.join(music_dirs())} "
          f"({summary['added']} nuevos, {summary['missing']} faltantes)")
    # DJ_PALOOZA_ANALYZE=0: no analizar en segundo plano al arrancar (se puede pedir desde la biblioteca)
    if os.environ.get("DJ_PALOOZA_ANALYZE", "1") == "0":
        library.analysis_queue.set_paused(True)
    status = library.analysis_queue.enqueue_unanalyzed(priority_ids=setlist_ids())
    if status.get('pendingFull'):
        print(f"Analizando {status['pendingFull']} temas en segundo plano...")
    if status.get('pendingBass'):
        print(f"Sacando bajo y tablatura de {status['pendingBass']} temas en segundo plano (primero los del setlist)...")
    with ThreadingSimpleServer(("", PORT), DJPaloozaHandler) as httpd:
        print(f"Sirviendo DJ Palooza en http://localhost:{PORT}")
        httpd.serve_forever()
