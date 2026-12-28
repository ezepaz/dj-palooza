"""Línea de tiempo de rekordbox contra la de la app en los M4A (arranque del AAC).

rekordbox no saltea las muestras de arranque que el codificador AAC deja al principio (1024 a 48 kHz)
y la app sí: lo importado se corre ese tanto, lo exportado vuelve a como lo cuenta rekordbox, y lo que
se importó antes de la corrección se pasa una sola vez, sin tocar lo que el usuario cambió.

    python -m unittest discover -s tests
"""
import json
import os
import unittest

import base_temporal  # noqa: F401  (antes que library: nunca la base real)
import numpy as np

import library  # noqa: E402
import rekordbox_xml  # noqa: E402

library.analysis_queue.set_paused(True)

SR = 48000
SHIFT = 1024 / SR
DIR = os.path.join(os.path.dirname(os.environ['DJ_PALOOZA_DB']), 'linea')


def make_m4a(path, seconds=3.0):
    """M4A de verdad (AAC con su arranque de 1024 muestras): golpes cada medio segundo desde 0,25 s."""
    import av
    y = np.zeros(int(SR * seconds), dtype=np.float32)
    for k in range(int(seconds * 2)):
        i = int((0.25 + k * 0.5) * SR)
        y[i:i + 200] = 0.8
    with av.open(path, 'w', format='ipod') as out:
        st = out.add_stream('aac', rate=SR)
        st.codec_context.layout = 'mono'
        for i in range(0, len(y), 1024):
            fr = av.AudioFrame.from_ndarray(y[i:i + 1024].reshape(1, -1), format='flt', layout='mono')
            fr.sample_rate = SR
            fr.pts = i
            for pk in st.encode(fr):
                out.mux(pk)
        for pk in st.encode(None):
            out.mux(pk)


def xml_for(path, inizio, cue):
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<DJ_PLAYLISTS Version="1.0.0">
  <PRODUCT Name="rekordbox" Version="7.3.0" Company="AlphaTheta"/>
  <COLLECTION Entries="1">
    <TRACK TrackID="1" Name="Golpes" AverageBpm="120.00" Tonality="Am" Location="{rekordbox_xml.path_to_location(path)}"
           Kind="Archivo M4A" TotalTime="3">
      <TEMPO Inizio="{inizio:.3f}" Bpm="120.00" Metro="4/4" Battito="1"/>
      <POSITION_MARK Name="golpe" Type="0" Start="{cue:.3f}" Num="0"/>
    </TRACK>
  </COLLECTION>
  <PLAYLISTS><NODE Type="0" Name="ROOT" Count="0"/></PLAYLISTS>
</DJ_PLAYLISTS>"""


def add_track(tid, path):
    with library._db_lock:
        library.db().execute("INSERT INTO tracks (id, path, filename, ext, title, added_at) VALUES (?,?,?,?,?,0)",
                             (tid, path, os.path.basename(path), os.path.splitext(path)[1], 'Golpes'))
        library.db().commit()


def user_of(tid):
    with library._db_lock:
        return json.loads(library.db().execute("SELECT user FROM tracks WHERE id=?", (tid,)).fetchone()['user'] or '{}')


class Timeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.makedirs(DIR, exist_ok=True)
        cls.m4a = os.path.join(DIR, 'golpes.m4a')
        make_m4a(cls.m4a)

    def setUp(self):
        base_temporal.verificar(library)
        with library._db_lock:
            for t in ('tracks', 'playlists', 'rekordbox', 'settings'):
                library.db().execute(f"DELETE FROM {t}")
            library.db().commit()

    def test_shift_only_for_aac(self):
        self.assertAlmostEqual(rekordbox_xml.timeline_shift(self.m4a), SHIFT, places=6)
        wav = os.path.join(DIR, 'golpes.wav')
        import soundfile as sf
        sf.write(wav, np.zeros(SR, dtype=np.float32), SR)
        self.assertEqual(rekordbox_xml.timeline_shift(wav), 0.0)
        self.assertEqual(rekordbox_xml.timeline_shift(os.path.join(DIR, 'no-existe.m4a')), 0.0)

    def test_app_audio_starts_after_the_priming(self):
        # El golpe escrito en 0,25 s suena en 0,25 s en la app: rekordbox lo ve 21,3 ms después
        y = library.decode_mono(self.m4a, 22050)
        first = int(np.argmax(np.abs(y) > 0.3)) / 22050
        self.assertAlmostEqual(first, 0.25, delta=0.002)

    def test_import_moves_grid_and_cues_and_export_brings_them_back(self):
        add_track('g1', self.m4a)
        rb_beat, rb_cue = 0.25 + SHIFT, 1.25 + SHIFT   # como lo cuenta rekordbox
        rekordbox_xml.import_xml(xml_for(self.m4a, rb_beat, rb_cue), {})
        u = user_of('g1')
        self.assertAlmostEqual(u['gridOffset'], 0.25, delta=0.0006)
        self.assertAlmostEqual(u['rekordbox']['shift'], SHIFT, places=6)
        cue = library.get_track('g1')['cues'][0]
        self.assertAlmostEqual(cue['time'], 1.25, delta=0.0006)
        out = rekordbox_xml.export_xml()
        self.assertIn(f'Inizio="{rb_beat:.3f}"', out)
        self.assertIn(f'Start="{rb_cue:.3f}"', out)

    def test_bar_numbers_stay_like_in_rekordbox(self):
        # El primer 1 de rekordbox a 10 ms: en la app queda apenas antes del audio, sin saltar un compás
        add_track('g2', self.m4a)
        rekordbox_xml.import_xml(xml_for(self.m4a, 0.010, 2.0), {})
        self.assertAlmostEqual(user_of('g2')['gridOffset'], 0.010 - SHIFT, delta=0.0006)
        self.assertIn('Inizio="0.010"', rekordbox_xml.export_xml())

    def _old_import(self, tid, grid_user, cues):
        """Como quedaba un tema importado antes de la corrección (posiciones crudas de rekordbox)."""
        add_track(tid, self.m4a)
        user = {'bpm': 120.0, 'gridOffset': grid_user, 'rekordbox': {'bpm': 120.0, 'gridOffset': 0.271}}
        with library._db_lock:
            library.db().execute("UPDATE tracks SET user=? WHERE id=?", (json.dumps(user), tid))
            library.db().commit()
        library.set_cues(tid, cues)
        tracks, _ = rekordbox_xml.parse(xml_for(self.m4a, 0.271, 1.271))
        rekordbox_xml.capture(tracks)

    def test_old_import_is_fixed_once(self):
        self._old_import('g3', 0.271, [{'slot': 0, 'time': 1.271}, {'slot': 1, 'time': 2.5}])
        st = rekordbox_xml.fix_timeline()
        self.assertEqual(st, {'fixed': 1, 'cues': 1})
        u = user_of('g3')
        self.assertAlmostEqual(u['gridOffset'], 0.271 - SHIFT, delta=0.0006)
        self.assertAlmostEqual(u['rekordbox']['gridOffset'], 0.271 - SHIFT, delta=0.0006)
        cues = {c['slot']: c['time'] for c in library.get_track('g3')['cues']}
        self.assertAlmostEqual(cues[0], 1.271 - SHIFT, delta=0.0006)   # el que vino de rekordbox
        self.assertEqual(cues[1], 2.5)                                  # el que puso el usuario
        self.assertEqual(rekordbox_xml.fix_timeline(), {'fixed': 0, 'cues': 0})  # una sola vez
        self.assertAlmostEqual(user_of('g3')['gridOffset'], 0.271 - SHIFT, delta=0.0006)

    def test_old_import_keeps_grid_moved_by_user(self):
        self._old_import('g4', 0.300, [{'slot': 0, 'time': 1.200}])
        rekordbox_xml.fix_timeline()
        u = user_of('g4')
        self.assertEqual(u['gridOffset'], 0.300)                        # la grilla que corrigió el usuario
        self.assertAlmostEqual(u['rekordbox']['gridOffset'], 0.271 - SHIFT, delta=0.0006)
        self.assertEqual(library.get_track('g4')['cues'][0]['time'], 1.2)  # cue movido por el usuario

    def test_reimport_after_old_import_does_not_shift_twice(self):
        self._old_import('g5', 0.271, [{'slot': 0, 'time': 1.271}])
        rekordbox_xml.import_xml(xml_for(self.m4a, 0.271, 1.271), {'cuesOverwrite': True})
        self.assertAlmostEqual(user_of('g5')['gridOffset'], 0.271 - SHIFT, delta=0.0006)
        self.assertAlmostEqual(library.get_track('g5')['cues'][0]['time'], 1.271 - SHIFT, delta=0.0006)


if __name__ == '__main__':
    unittest.main()
