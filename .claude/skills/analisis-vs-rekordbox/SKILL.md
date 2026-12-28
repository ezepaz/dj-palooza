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

Ojo con los M4A: rekordbox cuenta el arranque del AAC (21,3 ms en los de YouTube) y la app no. Compará
siempre contra `grid_offset(...) - rekordbox_xml.timeline_shift(ruta)` (el banco ya lo hace); si no,
los M4A parecen 21 ms corridos. Los MP3 con encabezado LAME se corren 25 o 50 ms según el archivo.

Para probar ideas sin re-analizar la biblioteca, el banco con caché de rasgos (no abre la base real):

```bash
python tools/eval_analysis.py export-recordbox.xml --cache <carpeta> --lib --variants actual,v1
python tools/eval_analysis.py export-recordbox.xml --cache <carpeta> --folder Pen-Juampi --stride 3
```

Extrae una vez por tema lo caro (envolventes, cromas) y corre las variantes encima. Medí siempre en
**dos grupos**: la biblioteca (donde se ajusta) y otra carpeta del XML (validación). Si mejora solo
donde ajustaste, no es una mejora. Pesado para la CPU: nunca mientras corren las pruebas en Chrome.

## Mejorar sin romper

1. Medí primero (línea de base).
2. Cambiá `library.py` (`detect_grid`; grilla v2: `offbeat_from_kick_env` para el medio beat,
   `downbeat_evidence` + `downbeat_from_evidence` para el 1; `key_from_chroma` para la tonalidad) y
   probá con algunos temas: `python -c "import library; print(library.analyze_file(r'<ruta>'))"`.
   `tests/test_analysis.py` arma un tema sintético con BPM y downbeat conocidos.
3. Para re-analizar todo, subí `ANALYSIS_VERSION`. Ojo: mientras la cola trabaja (~10 s por tema) los
   temas figuran «sin analizar» (sin forma de onda). Si el cambio solo sirve para temas nuevos, no la
   subas y marcá el método en el resultado (como `GRID_METHOD`). En pruebas usá una copia de la base
   con `DJ_PALOOZA_DB`.
4. Volvé a medir con la copia re-analizada y compará. No aceptes un cambio que empeore la grilla.
5. Corré las pruebas en Chrome (skill `probar-dj-palooza`): el piloto depende de la grilla.

Las correcciones del usuario y lo importado de rekordbox viven en la columna `user` y mandan sobre el
análisis: re-analizar no las pisa.
