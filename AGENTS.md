# AGENTS.md — guía para trabajar en DJ Palooza

Leé esto entero antes de tocar código. El estado del trabajo, lo que falta y el plan están en
[docs/CONTEXTO.md](docs/CONTEXTO.md). El manual de uso está en [README.md](README.md).

## Qué es

App web para tocar sets en vivo con un **Pioneer DDJ-WeGO3**, con **piloto automático** que mezcla
solo (en los compases marcados y como el usuario le enseñó), y **tablaturas de bajo** para improvisar
encima de la música. Motor de audio, decks, mixer, biblioteca y análisis propios. **Sin internet y sin
rekordbox.** Front en JavaScript puro (sin build ni frameworks) y servidor en Python (`http.server` +
SQLite + librosa).

El usuario es DJ y bajista, no programador. Escribe en castellano rioplatense informal (voseo). Todo
texto de la interfaz va en castellano con voseo («tocá», «llevalo»), igual que los comentarios del
código. Explicale en palabras simples, sin detalles de código.

## Reglas (obligatorias)

1. **rekordbox:** no copiar su código ni su interfaz (pantallas, íconos, colores, disposición exacta).
   No descifrar su base interna `master.db`. No usar los archivos de fábrica de rekordbox o Pioneer
   (sampler `Music/rekordbox/Sampler`, `PioneerDJ/Demo Tracks`). La única vía de datos es el **XML
   oficial** que exporta rekordbox (`rekordbox_xml.py`). Se pueden usar convenciones comunes de software
   DJ (dos decks, formas de onda, pads, CUE estilo CDJ, etc.) con diseño propio.
2. **No tocar el servidor del usuario:** él tiene `python server.py` corriendo en el **puerto 8000**.
   No lo pares ni lo reinicies. Probá siempre con el servidor de prueba (puerto 8010, copia de la base):
   ver «Cómo probar».
3. **Datos del usuario, nunca a git:** `library.db`, `cache/`, `export-recordbox.xml`, `respaldo/`.
4. **Git:** se trabaja directo en `main` (nada de ramas). Commit solo con el paso terminado y probado.
   **Preguntar siempre antes de hacer push** (repo privado `ezepaz/dj-palooza`).
5. **No pedir tokens ni claves por el chat.** No mandar datos personales a servicios externos.
6. **No romper lo que el usuario cuida** (correr las pruebas después de cada cambio):
   - el piloto automático: mezcla en el compás de salida/entrada marcado, frases de 4 compases, estilos,
     EXTENDER, MEZCLAR YA, SALTAR, tomar el control;
   - el aprendizaje de mezclas (ESTILO «Como vos», `mix-learn.js`);
   - la hoja de bajo para imprimir (PDF) y el HUD de bajo en vivo;
   - SYNC con fase de 1 a 3 ms, loops sin cortes, toma suave del controlador.

## Cómo correr

```bash
pip install -r requirements.txt   # numpy, scipy, librosa, soundfile, av, mutagen
python server.py                  # http://localhost:8000 (DJ_PALOOZA_PORT para otro puerto)
```

Variables: `DJ_PALOOZA_PORT`, `DJ_PALOOZA_MUSIC` (carpetas de música, `;` en Windows),
`DJ_PALOOZA_ANALYZE=0` (no analizar al arrancar), `DJ_PALOOZA_DB` (otra base, para probar).
Abrir en Chrome o Edge. Los cambios de JS/CSS se ven recargando la página; los de Python necesitan
reiniciar el servidor (el del usuario lo reinicia él).

## Cómo probar

```bash
npm install --prefix tests/e2e     # puppeteer-core (una vez; node_modules no va a git)
node tests/e2e/servidor.js         # servidor de prueba en el 8010 con una copia de library.db (dejalo corriendo)
node tests/e2e/correr.js           # todas las pruebas, solo el resumen (~20 min)
node tests/e2e/correr.js pilot     # una sola
```

Las pruebas usan Chrome de verdad (`CHROME_PATH` si no está en el lugar de siempre) y necesitan la
biblioteca analizada del usuario (los temas del setlist con grilla y stems). Cada prueba imprime
`OK`/`FALLA` por control. Ver [tests/e2e/README.md](tests/e2e/README.md).

Python: `python -m unittest discover -s tests`. **Cada prueba de Python importa primero
`base_temporal`** (antes que `library`): `library` lee `DJ_PALOOZA_DB` una sola vez, y una prueba que lo
importe sin base temporal hace que todas usen la base real. Pasó el 28/12 y vació `library.db` (se
recuperó del archivo). `base_temporal.verificar(library)` va antes de borrar tablas.

## Arquitectura

Página única (`index.html`). Cada `*.js` es un módulo IIFE que publica un objeto global; se cargan en
este orden (cada uno puede usar los anteriores, y los posteriores solo en tiempo de ejecución):

| Archivo | Global | Qué hace |
|---|---|---|
| `audio-engine.js` | `djEngine` | Web Audio: por deck trim, EQ de 3 bandas con kill (LR4), filtro, efectos de beat (`BeatFx`: FLANGER, PHASER, TRANS, ROLL, PING-PONG, CRUSH), fader, eco, reverb, stems (bajo aparte), cue por auriculares, crossfader con curvas, limitador, grabación. Emite `change` por cada control. |
| `loop-worklet.js` | — | AudioWorklets: `dj-looper` graba lo que suena y repite la frase exacta (loops sin cortes); `dj-roll` es el ROLL de los efectos. |
| `midi-learn.js` | `djMidi` | MIDI LEARN para cualquier controlador. |
| `mixer-ui.js` | `djMixerUI` | Mixer en pantalla. |
| `deck-ui.js` | `djDecks` | Decks: `<audio>` por deck, formas de onda, grilla (`gridFor`) y su editor, SYNC con seguimiento de fase, medidor de fase, hot cues, loops, SLIP, saltos, CUE estilo CDJ, nudge, eco/reverb, efectos de beat (FX A/B), historial de reproducciones. |
| `library-ui.js` | `djLibrary` | Biblioteca (`/api/library`), playlists, armado de sets, compatibilidad armónica, importar/exportar XML de rekordbox. |
| `bass-ui.js` | `djBass` | HUD de bajo (tonalidad, escala, acordes, tablatura, mástil), MODO BAJO/SOLO BAJO, hoja de bajo para imprimir. |
| `autopilot.js` | `djPilot` | Piloto automático: plan (cuándo y cómo mezclar), transición paso a paso, estilos, EXTENDER, MEZCLAR YA, SALTAR. |
| `mix-learn.js` | `djLearn` | Graba las mezclas a mano (en beats) y las devuelve al piloto para repetirlas. |
| `controller.js` | `djController` | Pioneer DDJ-WeGO3: mapa, luces, toma suave, monitor; `simulate()` para pruebas. |
| `vj.js` | `djVj` | Visuales a pantalla completa. |
| `app.js` | `djApp` | Núcleo: setlist (`setlist.csv`), deck al aire, transporte, flujo del show, notas. |

Python:

| Archivo | Qué hace |
|---|---|
| `server.py` | Servidor HTTP con rangos (audio), estáticos y API `/api/...` (ver abajo). |
| `library.py` | Escaneo de carpetas, SQLite (`library.db`), análisis con librosa (BPM y grilla, downbeat, tonalidad Krumhansl, energía, entrada/salida, forma de onda), cola de análisis en segundo plano. |
| `bass.py` | Separación del bajo (stems), transcripción (pyin) a tablatura, acordes por compás, secciones y riffs. |
| `rekordbox_xml.py` | Importar/exportar el XML oficial de rekordbox; guarda todo el XML; en los M4A pasa las posiciones a la línea de tiempo de la app (`timeline_shift`: rekordbox cuenta el arranque del AAC). |
| `set_builder.py` | Ordena sets (búsqueda con poda + recocido simulado) por tonalidad, BPM y capas. |

API principal: `GET /api/library`, `GET|POST /api/track/<id>` (datos del usuario, pisa al análisis),
`POST /api/track/<id>/cues`, `GET /api/track/<id>/waveform`, `GET /api/track/<id>/bass`,
`GET|POST /api/playlists`, `GET|POST /api/mixes` (+ `/update`, `/delete`), `POST /api/analyze`,
`POST /api/bass`, `GET /api/analyze/status`, `POST /api/rekordbox/import`, `POST /api/rekordbox/revert`,
`GET /api/rekordbox/export`, `POST /api/build_set`, `POST /save_setlist`. Audio en `/media/<id>`,
stems en `/stems/<id>.ogg`.

Datos: `library.db` (tablas `tracks` con `analysis` = análisis propio y `user` = correcciones del
usuario o importadas, que mandan; `playlists`; `mixes`), `cache/` (transcodificados, stems),
`setlist.csv` (el set del show, sí va a git). En el navegador, `localStorage` con claves
`dj_palooza_*` (preferencias del piloto, del bajo, del mixer, mapa MIDI, demoras medidas).

## Convenciones

- JS sin dependencias ni build; módulos IIFE con un global `djX`; estado en objetos simples. Nada de
  pedir cosas a internet (tipografías e íconos en `vendor/`).
- Tiempos musicales en beats y compases contra la grilla del deck (`djDecks.gridFor`, `barTimeFor`,
  `beatPos`); posiciones de audio en segundos.
- El mezclador se toca a través de `djEngine.deck(id).setX(...)`/`djApp.setCrossfader`: así se entera
  todo (eventos `change`, luces del controlador, toma suave, aprendizaje).
- Texto de la interfaz y comentarios en castellano (voseo). Mensajes cortos y concretos.
- Python: funciones simples, SQLite con `_db_lock`, JSON en columnas de texto. Cambios de esquema con
  `ALTER TABLE ... ADD COLUMN` o `CREATE TABLE IF NOT EXISTS` (la base del usuario ya existe).
- Si cambiás el análisis, subí `ANALYSIS_VERSION` (o `BASS_VERSION`) para que se vuelva a analizar.

## Skills

En `.claude/skills/` hay guías paso a paso (Claude Code las carga solo; en otros IDE leelas como
documentación): probar sin tocar el servidor del usuario, y revisar el análisis contra rekordbox.
