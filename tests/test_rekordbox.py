"""Pruebas de la captura completa del XML de rekordbox (sin audio: base temporal y XML inventado).

    python -m unittest discover -s tests
"""
import json
import os
import sys
import tempfile
import unittest

TMP = tempfile.mkdtemp(prefix='djp-test-')
os.environ['DJ_PALOOZA_DB'] = os.path.join(TMP, 'library.db')
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import library  # noqa: E402
import rekordbox_xml  # noqa: E402

library.analysis_queue.set_paused(True)  # sin audio: que no intente analizar el bajo

MUSIC = os.path.join(TMP, 'Mi Musica')
FACTORY = 'file://localhost/C:/Users/x/Music/rekordbox/Sampler/OSC_SAMPLER/NOISE.wav'


def loc(path):
    return rekordbox_xml.path_to_location(path)


def make_xml(music):
    a = os.path.join(music, 'dj', 'Tema A.flac')
    b = os.path.join(music, 'Pen', 'Tema B.mp3')
    a_other_case = os.path.join(music, 'DJ', 'Tema A.flac')
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="rekordbox" Version="7.3.0" Company="AlphaTheta"/>
  <COLLECTION Entries="4">
    <TRACK TrackID="1" Name="Tema A" Artist="Alguien" Album="Disco" Genre="House" Year="2021" Label="Sello"
           Comments="para abrir" PlayCount="7" Rating="204" Colour="0xFF007F" DateAdded="2024-05-01"
           AverageBpm="124.00" Tonality="Am" Location="{loc(a)}" Kind="Archivo FLAC" TotalTime="300">
      <TEMPO Inizio="0.120" Bpm="124.00" Metro="4/4" Battito="1"/>
      <TEMPO Inizio="120.120" Bpm="125.00" Metro="4/4" Battito="1"/>
      <POSITION_MARK Name="drop" Type="0" Start="60.120" Num="0" Red="40" Green="226" Blue="20"/>
      <POSITION_MARK Name="" Type="0" Start="30.000" Num="-1"/>
      <POSITION_MARK Name="loop" Type="4" Start="90.000" End="97.742" Num="-1"/>
    </TRACK>
    <TRACK TrackID="2" Name="Tema A" AverageBpm="124.00" Location="{loc(a_other_case)}" Kind="Archivo FLAC"/>
    <TRACK TrackID="3" Name="Tema B" Artist="Otro" Genre="Techno" AverageBpm="130.00" Tonality="5A"
           Location="{loc(b)}" Kind="Archivo MP3">
      <TEMPO Inizio="0.500" Bpm="130.00" Metro="4/4" Battito="1"/>
      <POSITION_MARK Name="" Type="0" Start="10.0" Num="1"/>
    </TRACK>
    <TRACK TrackID="4" Name="NOISE" Location="{FACTORY}" Kind="Archivo WAV"/>
  </COLLECTION>
  <PLAYLISTS>
    <NODE Type="0" Name="ROOT" Count="1">
      <NODE Name="Mi lista" Type="1" KeyType="0" Entries="2"><TRACK Key="1"/><TRACK Key="3"/></NODE>
    </NODE>
  </PLAYLISTS>
</DJ_PLAYLISTS>""", a, b


def add_track(tid, path):
    with library._db_lock:
        library.db().execute("INSERT INTO tracks (id, path, filename, ext, title, added_at) VALUES (?,?,?,?,?,0)",
                             (tid, path, os.path.basename(path), os.path.splitext(path)[1], os.path.basename(path)))
        library.db().commit()


def user_of(tid):
    with library._db_lock:
        return json.loads(library.db().execute("SELECT user FROM tracks WHERE id=?", (tid,)).fetchone()['user'] or '{}')


class RekordboxCapture(unittest.TestCase):
    def setUp(self):
        with library._db_lock:
            for t in ('tracks', 'playlists', 'rekordbox', 'settings'):
                library.db().execute(f"DELETE FROM {t}")
            library.db().commit()
        self.xml, self.a, self.b = make_xml(MUSIC)

    def test_parse_keeps_everything(self):
        tracks, playlists = rekordbox_xml.parse(self.xml)
        t = tracks['1']
        self.assertEqual(len(t['tempo']), 2)
        self.assertEqual(t['tempo'][1]['bpm'], 125.0)
        self.assertEqual([m['num'] for m in t['marks']], [0, -1, -1])
        self.assertAlmostEqual(t['marks'][2]['end'], 97.742)
        self.assertEqual(t['marks'][0]['rgb'], [40, 226, 20])
        self.assertEqual(t['attrs']['Label'], 'Sello')
        self.assertEqual(playlists[0]['name'], 'Mi lista')

    def test_capture_skips_factory_and_duplicates(self):
        tracks, _ = rekordbox_xml.parse(self.xml)
        entries, factory = rekordbox_xml.capture(tracks)
        self.assertEqual(factory, 1)
        paths = sorted(os.path.basename(e['path']) for e in entries)
        expected = ['Tema A.flac', 'Tema B.mp3'] if os.name == 'nt' else ['Tema A.flac', 'Tema A.flac', 'Tema B.mp3']
        self.assertEqual(paths, expected)
        a = library.rb_find(self.a)
        self.assertEqual(a['album'], 'Disco')        # el más completo de los dos
        self.assertEqual(a['rating'], 4)
        self.assertEqual(a['colour'], '#ff007f')
        moved = library.rb_find(os.path.join(TMP, 'otra carpeta', 'Tema B.mp3'))
        self.assertEqual(moved['genre'], 'Techno')   # se encuentra por nombre de archivo si se movió
        self.assertIsNone(library.rb_find(os.path.join(TMP, 'NOISE.wav')))

    def test_import_applies_grid_key_cues_meta(self):
        add_track('a1', self.a)
        stats = rekordbox_xml.import_xml(self.xml, {})
        self.assertEqual(stats['matched'], 1)
        self.assertEqual(stats['factory'], 1)
        u = user_of('a1')
        self.assertEqual(u['bpm'], 124.0)
        self.assertAlmostEqual(u['gridOffset'], 0.12)
        self.assertEqual(u['camelot'], '8A')
        for k, v in {'album': 'Disco', 'genre': 'House', 'year': 2021, 'label': 'Sello', 'comment': 'para abrir',
                     'rating': 4, 'color': '#ff007f', 'dateAdded': '2024-05-01', 'rbPlayCount': 7}.items():
            self.assertEqual(u[k], v, k)
        self.assertEqual(len(u['rekordbox']['tempos']), 2)
        self.assertEqual(len(u['rekordbox']['memory']), 2)
        cues = library.get_track('a1')['cues']
        self.assertEqual(cues[0]['color'], '#28e214')  # el color del hot cue en rekordbox
        t = [x for x in library.list_tracks() if x['id'] == 'a1'][0]
        self.assertEqual(t['genre'], 'House')
        self.assertTrue(t['fromRekordbox'])
        self.assertEqual(stats['playlists'], 1)

    def test_user_edits_are_not_overwritten(self):
        add_track('a1', self.a)
        library.update_user('a1', {'genre': 'Deep House', '_reanalyzeBass': False})
        rekordbox_xml.import_xml(self.xml, {})
        self.assertEqual(user_of('a1')['genre'], 'Deep House')

    def test_new_tracks_inherit_stored_data(self):
        tracks, _ = rekordbox_xml.parse(self.xml)
        rekordbox_xml.capture(tracks)
        add_track('b1', self.b)                       # se agrega la carpeta después
        stats = rekordbox_xml.apply_stored(['b1'])
        self.assertEqual(stats['applied'], 1)
        u = user_of('b1')
        self.assertEqual(u['bpm'], 130.0)
        self.assertEqual(u['camelot'], '5A')
        self.assertEqual(u['genre'], 'Techno')
        self.assertEqual(len(library.get_track('b1')['cues']), 1)
        self.assertEqual(rekordbox_xml.apply_stored(['b1'])['applied'], 0)  # una sola vez

    def test_capture_on_start_meta_only_once(self):
        path = os.path.join(TMP, 'export-recordbox.xml')
        with open(path, 'w', encoding='utf-8') as f:
            f.write(self.xml)
        os.environ['DJ_PALOOZA_REKORDBOX_XML'] = path
        try:
            add_track('a1', self.a)
            library.update_user('a1', {'bpm': 123.0, 'gridOffset': 0.3, '_reanalyzeBass': False})
            info = rekordbox_xml.capture_on_start()
            self.assertEqual(info['stored'], 2 if os.name == 'nt' else 3)
            u = user_of('a1')
            self.assertEqual(u['bpm'], 123.0)            # no toca la grilla
            self.assertEqual(u['gridOffset'], 0.3)
            self.assertEqual(u['album'], 'Disco')        # completa metadatos
            self.assertIsNone(rekordbox_xml.capture_on_start())  # mismo archivo: no repite
            s = library.rb_summary()
            self.assertEqual(s['inLibrary'], 1)
        finally:
            del os.environ['DJ_PALOOZA_REKORDBOX_XML']

    def test_scan_skips_copies_in_other_folders(self):
        d1, d2 = os.path.join(TMP, 'scan1'), os.path.join(TMP, 'scan2', 'sub')
        for d in (d1, d2):
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, 'Mismo tema.mp3'), 'wb') as f:
                f.write(b'x' * 1000)
        with open(os.path.join(d2, 'Otro.mp3'), 'wb') as f:
            f.write(b'y' * 500)
        r = library.scan([d1, os.path.dirname(d2)])
        self.assertEqual(r['added'], 2)
        self.assertEqual(r['copies'], 1)
        r = library.scan([d1, os.path.dirname(d2)])
        self.assertEqual((r['added'], r['copies'], r['missing']), (0, 1, 0))

    def test_revert_removes_imported_meta(self):
        add_track('a1', self.a)
        rekordbox_xml.import_xml(self.xml, {})
        rekordbox_xml.revert_import()
        u = user_of('a1')
        self.assertNotIn('album', u)
        self.assertNotIn('bpm', u)
        self.assertNotIn('rekordbox', u)

    def test_revert_keeps_grid_edited_by_user(self):
        add_track('a1', self.a)
        rekordbox_xml.import_xml(self.xml, {})
        library.update_user('a1', {'bpm': 62.0, '_reanalyzeBass': False})   # ÷2 a mano
        rekordbox_xml.revert_import()
        u = user_of('a1')
        self.assertEqual(u['bpm'], 62.0)
        self.assertAlmostEqual(u['gridOffset'], 0.12)  # la grilla queda entera
        self.assertNotIn('camelot', u)

    def test_export_keeps_rekordbox_data(self):
        add_track('a1', self.a)
        rekordbox_xml.import_xml(self.xml, {})
        library.update_user('a1', {'rating': 2, 'color': '#3b82f6', '_reanalyzeBass': False})
        back, _ = rekordbox_xml.parse(rekordbox_xml.export_xml())
        t = list(back.values())[0]
        a = t['attrs']
        self.assertEqual((a['Genre'], a['Album'], a['Label'], a['Comments'], a['Year']), ('House', 'Disco', 'Sello', 'para abrir', '2021'))
        self.assertEqual(a['Rating'], '102')               # lo que cambió el usuario
        self.assertEqual(a['Colour'], '0x3B82F6')
        self.assertEqual(len(t['tempo']), 2)               # BPM variable intacto
        kinds = sorted((m['type'], m['num']) for m in t['marks'])
        self.assertEqual(kinds, [(0, -1), (0, 0), (4, -1)])  # hot cue, memory cue y loop
        # Si el usuario corrige la grilla, sale una sola marca de tempo con la grilla nueva
        library.update_user('a1', {'gridOffset': 0.2, '_reanalyzeBass': False})
        t = list(rekordbox_xml.parse(rekordbox_xml.export_xml())[0].values())[0]
        self.assertEqual(len(t['tempo']), 1)
        self.assertAlmostEqual(t['tempo'][0]['start'], 0.2)


if __name__ == '__main__':
    unittest.main()
