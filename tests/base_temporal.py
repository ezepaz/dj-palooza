"""Base de datos temporal para las pruebas. Importalo PRIMERO en cada prueba, antes que `library`:

    import base_temporal  # noqa: F401  (siempre primero)
    import library

`library` lee DJ_PALOOZA_DB una sola vez, cuando se importa. Si una prueba lo importa antes sin esto,
todas las pruebas que vienen después usan la base real del usuario. Pasó el 28/12: una prueba nueva
importó `library` sin base temporal y las de rekordbox vaciaron library.db (se recuperó del archivo).
Por eso este módulo, además de elegir la base temporal, corta todo si `library` ya apunta a otra base,
y `verificar()` se llama antes de borrar tablas.
"""
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REAL = os.path.normcase(os.path.abspath(os.path.join(ROOT, 'library.db')))
TEMP = os.path.normcase(os.path.abspath(tempfile.gettempdir()))


def es_temporal(path):
    p = os.path.normcase(os.path.abspath(path or ''))
    return p != REAL and p.startswith(TEMP + os.sep)


def verificar(library):
    """Antes de borrar o pisar datos: corta si la base no es una temporal."""
    if not es_temporal(library.DB_PATH):
        raise RuntimeError(f'Las pruebas no tocan esta base: {library.DB_PATH}')


if 'library' in sys.modules:
    verificar(sys.modules['library'])
else:
    os.environ['DJ_PALOOZA_DB'] = os.path.join(tempfile.mkdtemp(prefix='djp-test-'), 'library.db')
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
