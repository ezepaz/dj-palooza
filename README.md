# DJ Palooza

App web para armar y tocar sets: la lógica de dj-palooza (capas Textura/Cimiento/Puente,
saltos de BPM, energía, tablaturas de bajo y show en vivo) con motor de audio, decks,
mixer y biblioteca propios. No depende de software DJ externo.

## Cómo correrla

```bash
pip install -r requirements.txt
python server.py
```

Abrí `http://localhost:8000` en Chrome o Edge. El motor de audio se activa con el primer clic.

- **Carpetas de música:** por defecto `~/Music/dj-palooza`. Para usar otras, definí
  `DJ_PALOOZA_MUSIC` (varias carpetas separadas por `;` en Windows).
- **Puerto:** variable `DJ_PALOOZA_PORT` (por defecto 8000).
- Al arrancar, el servidor escanea las carpetas y analiza en segundo plano los temas nuevos.
  El análisis se guarda en `library.db`, y los AIFF convertidos a FLAC en `cache/`.
  Ninguno de los dos se sube a git.

## Qué hay

| Parte | Archivos |
|---|---|
| Motor de audio (Web Audio): EQ de 3 bandas con kill, filtro, pitch con keylock, crossfader con curvas, cue por auriculares (split o placa de 4 canales), limitador, grabación | `audio-engine.js` |
| Mixer | `mixer-ui.js` |
| Decks: formas de onda por bandas, beatgrid, SYNC con corrección de fase, 8 hot cues, loops de 1 a 32 compases, nudge, quantize | `deck-ui.js` |
| Biblioteca: colección, setlist, playlists y sets; filtros, compatibilidad armónica, armado de sets | `library-ui.js` |
| MIDI Learn (prioridad sobre el mapeo fijo del DDJ-WeGO) | `midi-learn.js` |
| Análisis (BPM y beatgrid, compases, tonalidad Camelot, energía, forma de onda, entrada/salida sugeridas) y base de datos | `library.py` |
| Armado de sets con las reglas de dj-palooza | `set_builder.py` |
| Servidor y API | `server.py` |

El `setlist.csv` suma una columna `ID Biblioteca` para enlazar cada tema con su archivo.
Los temas que tienen el ID de YouTube entre corchetes en el nombre del archivo se enlazan solos.

## rekordbox (opcional)

dj-palooza no necesita rekordbox. Si lo tenés, podés aprovechar su trabajo con su XML oficial,
sin tocar su base interna. Los botones están en la barra lateral de la biblioteca.

- **Importar XML:** en rekordbox, *File → Export Collection in xml format*; después elegí ese
  archivo. Trae BPM y beatgrid, tonalidad, hot cues y playlists, y enlaza los temas por ruta o
  por nombre de archivo. **Revertir importación** vuelve al análisis propio.
- **Exportar XML:** la playlist o el set abierto (o toda la colección) en formato rekordbox, con
  beatgrid, tonalidad, hot cues y los compases IN/OUT como memory cues.

## Automix

La mezcla arranca N compases antes del compás de salida del tema (por defecto 1, como el
export MP3). Opciones en la barra de la consola:

- **SYNC:** iguala tempo y fase del tema entrante.
- **BASS SWAP:** intercambia los graves a mitad de la mezcla.
- **TEMPO ORIG.:** después de la mezcla vuelve de a poco al tempo original del tema.

## Atajos de teclado

| Tecla | Acción |
|---|---|
| `M` | Mostrar u ocultar la consola |
| `L` | Biblioteca (`Esc` cierra, `Enter` carga el tema seleccionado) |
| `Z` / `X` | Cue / play del deck A |
| `N` / `B` | Cue / play del deck B |
| `1`–`8` | Hot cues del deck A (`Shift`: deck B) |
| `Q` | Quantize |

En la biblioteca:

- **Tipo y energía:** clic en un tema ya seleccionado para cambiarlos.
- **BPM y tonalidad:** `Shift`+clic para corregirlos a mano.
