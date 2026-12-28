"""Pruebas de la biblioteca sin audio (base temporal): historial de reproducciones.

    python -m unittest discover -s tests
"""
import os
import sys
import tempfile
import unittest

if 'library' not in sys.modules:
    os.environ['DJ_PALOOZA_DB'] = os.path.join(tempfile.mkdtemp(prefix='djp-test-'), 'library.db')
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import library  # noqa: E402

library.analysis_queue.set_paused(True)


def add_track(tid, title):
    with library._db_lock:
        library.db().execute("INSERT INTO tracks (id, path, filename, ext, title, added_at) VALUES (?,?,?,?,?,0)",
                             (tid, f'C:/m/{title}.mp3', f'{title}.mp3', '.mp3', title))
        library.db().commit()


class History(unittest.TestCase):
    def setUp(self):
        with library._db_lock:
            for t in ('tracks', 'history'):
                library.db().execute(f"DELETE FROM {t}")
            library.db().commit()
        add_track('t1', 'Uno')
        add_track('t2', 'Dos')

    def test_counts_and_list(self):
        self.assertEqual(library.add_play('t1', 'A', 45)['plays'], 1)
        library.add_play('t2', 'B', 31)
        r = library.add_play('t1', 'B', 60)
        self.assertEqual(r['plays'], 2)
        tracks = {t['id']: t for t in library.list_tracks()}
        self.assertEqual(tracks['t1']['plays'], 2)
        self.assertEqual(tracks['t2']['plays'], 1)
        self.assertEqual(library.get_track('t1')['plays'], 2)
        h = library.list_history()
        self.assertEqual([x['trackId'] for x in h], ['t1', 't2', 't1'])  # lo último primero
        self.assertEqual(h[0]['title'], 'Uno')
        self.assertEqual(h[0]['deck'], 'B')

    def test_unknown_track(self):
        self.assertIsNone(library.add_play('nada'))
        self.assertNotIn('plays', library.get_track('t1'))


if __name__ == '__main__':
    unittest.main()
