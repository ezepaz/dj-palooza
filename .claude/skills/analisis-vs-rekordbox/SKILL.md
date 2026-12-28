---
name: analisis-vs-rekordbox
description: Medir y mejorar el análisis propio (librosa) de BPM, grilla, downbeat y tonalidad comparándolo con los valores que rekordbox dejó en su XML oficial. Usar antes y después de tocar detect_grid, detect_downbeat, detect_key o el import de rekordbox.
---

# Análisis propio contra rekordbox

rekordbox no es la verdad absoluta, pero es una buena referencia: el usuario tocó años con sus grillas
y tonalidades. La única fuente permitida es el **XML oficial** (`export-recordbox.xml` en la carpeta de
la app, no va a git). No descifrar `master.db`, no leer los archivos internos de rekordbox, no usar
sus archivos de fábrica.

## Medir

```bash
python tools/compare_rekordbox.py export-recordbox.xml            # usa library.db en solo lectura
python tools/compare_rekordbox.py export-recordbox.xml --db <otra.db> --csv informe.csv
```

Compara, para cada tema de la biblioteca que también está en el XML, el **análisis propio**
(columna `analysis`, no las correcciones del usuario) contra rekordbox:

- BPM: igual (±0,05), mitad o doble, otro.
- Grilla: diferencia de fase en ms (módulo beat) y si el 1 del compás coincide (módulo compás).
- Tonalidad: igual, relativa (misma armadura), vecina en la rueda Camelot, otra.
- Temas con varios tempos en rekordbox (BPM variable): se informan aparte.

Guardá el resumen en `docs/CONTEXTO.md` con la fecha, para comparar después de cada cambio.

## Mejorar sin romper

1. Medí primero (línea de base).
2. Cambiá `library.py` (`detect_grid`, `fix_offbeat`, `detect_downbeat`, `detect_key`) y probá con
   algunos temas: `python -c "import library; print(library.analyze_file(r'<ruta>'))"`.
3. Subí `ANALYSIS_VERSION` para que la cola vuelva a analizar todo (en el servidor del usuario lo hace
   él al reiniciar; en pruebas usá una copia de la base con `DJ_PALOOZA_DB`).
4. Volvé a medir con la copia re-analizada y compará. No aceptes un cambio que empeore la grilla.
5. Corré las pruebas en Chrome (skill `probar-dj-palooza`): el piloto depende de la grilla.

Las correcciones del usuario y lo importado de rekordbox viven en la columna `user` y mandan sobre el
análisis: re-analizar no las pisa.
