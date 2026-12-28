"""Análisis de punta a punta con una pista armada a propósito: BPM, fase en el bombo (y no en el
hi-hat del contratiempo, que suena más fuerte en los agudos) y el 1 del compás (los acordes
cambian en el 1 y la música entra fuerte en un 1)."""
import os
import shutil
import tempfile
import unittest

import base_temporal  # noqa: F401  (antes que library: nunca la base real)
import numpy as np

import library  # noqa: E402

SR = library.SR
BPM = 124.0
FIRST = 0.35    # s: primer 1 del compás
BARS = 40


def synth(bpm=BPM, first=FIRST, bars=BARS, sr=SR, seed=1):
    rng = np.random.default_rng(seed)
    beat = 60.0 / bpm
    n = int((first + bars * 4 * beat + 2) * sr)
    y = np.zeros(n, dtype=np.float64)
    t = np.arange(int(0.25 * sr)) / sr
    kick = np.sin(2 * np.pi * (50 + 70 * np.exp(-t * 30)) * t) * np.exp(-t * 16)
    th = np.arange(int(0.04 * sr)) / sr
    hat = np.diff(rng.standard_normal(len(th) + 1)) * np.exp(-th * 80)

    def add(sig, at, gain):
        s = int(round(at * sr))
        e = min(n, s + len(sig))
        if s < n:
            y[s:e] += sig[:e - s] * gain

    for b in range(bars * 4):
        add(kick, first + b * beat, 0.9)
        add(hat, first + (b + 0.5) * beat, 0.9)
    chords = [(261.6, 329.6, 392.0), (220.0, 261.6, 329.6), (174.6, 220.0, 261.6), (196.0, 246.9, 293.7)]
    tt = np.arange(int(4 * beat * sr)) / sr
    fade = np.minimum(1, tt / 0.01) * np.minimum(1, tt[::-1] / 0.01)
    for bar in range(bars):
        level = 0.05 if bar < 16 else 0.14      # entra fuerte en el compás 17
        tone = sum(np.sin(2 * np.pi * f * tt) for f in chords[bar % 4]) * level * fade
        add(tone, first + bar * 4 * beat, 1.0)
    return (y / np.max(np.abs(y)) * 0.8).astype(np.float32)


class AnalisisDePuntaAPunta(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import soundfile as sf
        cls.tmp = tempfile.mkdtemp(prefix='djp-analisis-')
        cls.path = os.path.join(cls.tmp, 'sintetico.wav')
        sf.write(cls.path, synth(), SR)
        cls.result, _wf = library.analyze_file(cls.path)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_bpm(self):
        self.assertAlmostEqual(self.result['bpm'], BPM, delta=0.05)

    def test_grilla_en_el_bombo_y_en_el_1(self):
        bar = 240.0 / BPM
        off = self.result['gridOffset']
        err = (off - FIRST + bar / 2) % bar - bar / 2
        beat = 60.0 / BPM
        self.assertLess(abs(err), 0.015, f'gridOffset {off:.4f}: corrido {err * 1000:.0f} ms '
                        f'({err / beat:+.2f} beats) del 1 real {FIRST}')

    def test_marca_el_metodo(self):
        self.assertEqual(self.result.get('gridMethod'), 2)


if __name__ == '__main__':
    unittest.main()
