# Contexto, decisiones y plan

Última actualización: 2026-12-31. Para las reglas y la arquitectura, ver [AGENTS.md](../AGENTS.md).

## Historia y decisiones

| Fecha | Qué | Commit |
|---|---|---|
| 2026-08-14 | dj-palooza original: setlist en CSV, reproducción por YouTube, análisis con librosa, solvers del orden del set. | `ffd18ae` |
| 2026-12-26 | El usuario pidió «ingeniería inversa de rekordbox». **No se hace**: la licencia prohíbe descompilarlo. En su lugar, motor DJ propio con las convenciones de cualquier software DJ y la lógica de sets de dj-palooza (capas Textura/Cimiento/Puente, energía, saltos de BPM, notas teatrales). | `976b2c5` |
| 2026-12-26 | rekordbox no tiene API pública: integración **opcional** por su XML oficial (importar grilla, tonalidad, hot cues, playlists; exportar). rekordbox 7.3 (USB OneLibrary, DJM-A7, parche PRO DJ LINK) no aporta nada para tocar desde la compu. | `5f9aa9b` |
| 2026-12-26 | Comparación exhaustiva rekordbox vs dj-palooza (12 agentes): «podés desinstalar rekordbox»; quedaron huecos (ver abajo). | — |
| 2026-12-26 | Piloto automático, DDJ-WeGO3, bajo en vivo (stems + tablaturas + hoja para imprimir), todo sin internet; se sacaron 25 scripts viejos. | `5736fd6` |
| 2026-12-27 | El piloto aprende las mezclas que el usuario hace a mano y las repite (ESTILO «Como vos»). | `606a638` |
| 2026-12-28 | Pedido: trabajar de noche para que dj-palooza deje a rekordbox «viejo», **conservando la UX que cualquier DJ conoce** y sin tocar el piloto, la hoja de bajo, la mezcla en compases marcados ni el aprendizaje. Y **capturar ya los datos de rekordbox**: la licencia se termina en días. | este trabajo |
| 2026-12-28 | **Incidente:** una prueba de Python nueva (`test_analysis.py`) importó `library` sin base temporal y, como `library` lee `DJ_PALOOZA_DB` una sola vez, las pruebas de rekordbox vaciaron la `library.db` real (00:57). Se recuperó todo: 86 temas leídos de las páginas libres del archivo (SQLite no pisa lo borrado enseguida) y 2 temas, la playlist y el bajo de 1 tema desde la copia de prueba de las 22:54; verificado columna por columna. Lo dañado y lo restaurado quedaron en `respaldo/`. Desde entonces `tests/base_temporal.py` es obligatorio y corta si la base no es temporal. | este trabajo |
| 2026-12-28 | rekordbox cuenta el arranque del AAC en los M4A (1024 muestras, 21,3 ms) y la app no: la grilla y los cues importados se corren al importar, vuelven a como los cuenta rekordbox al exportar, y lo ya importado se pasa una vez al arrancar el servidor. La grilla propia se adelanta al ataque (23 ms). | este trabajo |

Lo que el usuario cuida y no se cambia: el piloto mezcla solo en los compases de salida/entrada
marcados (setlist), con frases de 4 compases, y repite sus mezclas aprendidas; la hoja de bajo para
imprimir; tocar con el WeGO3 sin internet.

## Datos de rekordbox

- `export-recordbox.xml` (no va a git): exportado el 26/12 con rekordbox 7.3.0. 758 temas:
  464 en `Documents/Mi Musica/Pen-Juampi`, 262 en `Documents/Mi Musica/dj-palooza` (dos grafías de la
  misma carpeta), 32 archivos de fábrica (sampler y demos de Pioneer: **no se usan**).
  Trae grilla (`TEMPO`; 136 temas con varios tempos), tonalidad (593), 516 hot cues, artista, álbum,
  género, año, sello, fecha de alta, reproducciones (37), comentarios (10). Sin memory cues, loops,
  colores ni estrellas. Una playlist: `DJ_Palooza_88_Temas` (86).
- La biblioteca real (`library.db`, 88 temas en `~/Music/dj-palooza`) ya tiene importados grilla,
  tonalidad y hot cues de rekordbox en los 88, y la playlist.
- **Captura completa (28/12):** tabla `rekordbox` en `library.db` (clave = ruta normalizada, `name_key` =
  nombre de archivo; `data` = JSON con todo lo del tema, incluidos los atributos crudos del XML, todos
  los `TEMPO` y todas las `POSITION_MARK`). Se llena al importar o al arrancar el servidor si hay
  `export-recordbox.xml` en la carpeta de la app (una vez por versión del archivo: setting
  `rekordboxXml`). Con el XML del 26/12: **638 temas guardados**, 32 de fábrica descartados, 88 ya en la
  biblioteca. Al escanear temas nuevos (o con **AGREGAR** en la barra lateral, `POST
  /api/library/folders`) heredan grilla (política «best»), tonalidad, cues y metadatos guardados
  (`apply_stored`, una sola vez por tema). Probado en la copia: AGREGAR `Pen-Juampi` sumó 778 temas
  (393 con datos de rekordbox, 144 copias evitadas por nombre+tamaño).
- Metadatos en `user`: `album`, `genre`, `year`, `label`, `comment`, `rating` (0-5), `color` (#rrggbb),
  `dateAdded`, `rbPlayCount`; nunca pisan lo que puso el usuario. `user.rekordbox` guarda lo importado
  (para revertir) más `tempos` (BPM variable), `memory` (memory cues y loops) y `meta`.
- Exportar XML devuelve todo eso (varios `TEMPO` si la grilla no se tocó desde la importación).
- La base real se completa (tabla `rekordbox`, metadatos, `tempos`) cuando el usuario reinicie su
  `server.py` con este código: su servidor del puerto 8000 seguía con el código anterior.
- **Línea de tiempo de los M4A** (`rekordbox_xml.timeline_shift`): el codificador AAC deja al principio
  muestras de arranque que el archivo marca para saltear (1024 a 48 kHz en los bajados de YouTube; PyAV
  lo muestra como primer paquete en `pts = -1024`). La app (PyAV, Chrome y los stems) las saltea y
  rekordbox no, así que en los M4A sus posiciones caen 21,3 ms tarde. Medido en 25 temas que arrancan
  con un golpe: primer beat de rekordbox − primer ataque del archivo = 20 ms de mediana en M4A, ±2 ms
  en AIFF y FLAC. Lo importado se guarda ya corrido (`user.rekordbox.shift`), sin dar la vuelta al
  compás (la grilla puede quedar apenas negativa: los compases se numeran como en rekordbox); el
  export suma el corrimiento. Lo importado antes se pasa una sola vez al arrancar (`fix_timeline`, y
  también antes de cada importación), solo si sigue igual a como vino (grilla igual a la importada,
  cues en la posición del XML). En la copia de la base real: 51 grillas y 53 cues. `tempos` y `memory`
  quedan como vinieron (solo se usan para exportar). Pruebas: `tests/test_timeline.py`.
- **MP3:** rekordbox se corre 25 o 50 ms en los MP3 con encabezado LAME (según el archivo) y coincide
  en los que no lo tienen: no es fijo y no se corrige. En la biblioteca hay uno (*Giv Me Luv*): si suena
  corrido, se arregla con el editor de grilla.
- **No está en el XML** (se pierde al desinstalar si no hay respaldo): My Tags, historial, análisis de
  frases, formas de onda de rekordbox. Se le pidió al usuario el respaldo oficial
  (rekordbox → Archivo → Biblioteca → Copia de seguridad de la biblioteca).
- No se descifra `master.db` ni se leen los archivos internos de análisis de rekordbox (regla 1).

## Qué falta frente a rekordbox (revisado contra el código el 28/12)

Ya está: decks con formas de onda, grilla, SYNC con fase, keylock, pitch, CUE, hot cues, loops sin
cortes (y IN/OUT, ½, ×2), saltos de compases, quantize, eco y reverb, mixer completo (EQ con kill,
filtro, trim, medidores, cue por auriculares, curvas de crossfader), grabación, MIDI LEARN y WeGO3,
biblioteca con playlists y compatibilidad armónica, armado de sets, piloto (mejor que el automix de
rekordbox), stems de bajo y tablaturas (no existe en rekordbox).

| Falta | Importa para tocar | Plan |
|---|---|---|
| Guardar todos los datos del XML (metadatos, varios tempos, temas fuera de la biblioteca) | sí, urgente | **hecho** (28/12) |
| CUE estilo CDJ (mantener apretado para preescuchar) | sí | **hecho** (28/12) |
| Editor de grilla en el deck (correr la grilla, «el 1 acá», BPM ×2/÷2) | sí | **hecho** (28/12) |
| Medidor de fase entre decks | sí | **hecho** (28/12) |
| Saltos de 1 y 2 beats, mover loop (ya estaba), reloop | sí | **hecho** (28/12) |
| Loops de menos de 1 beat | bajo | pendiente: probar antes que el looper sin cortes los aguante |
| Preescucha en la biblioteca (sin cargar en un deck) | sí | **hecho** (28/12): por auriculares; con salida estéreo solo con los decks parados |
| Historial y cantidad de reproducciones | sí | **hecho** (28/12): tabla `history`, 30 s en el master = 1 vez |
| Estrellas y color por tema | sí | **hecho** (28/12) |
| Más efectos (delay, flanger, phaser, crush, roll) con dry/wet y tiempo en beats | medio | **hecho** (28/12): FX A/B con FLANGER, PHASER, TRANS, ROLL, PING-PONG, CRUSH (`tests/e2e/fx.js`) |
| Slip | medio | **hecho** para loops (28/12, botón SLIP; `tests/e2e/deck.js`) y el ROLL; falta para hot cues |
| BPM variable (grilla con varios tempos) | bajo para electrónica | datos guardados; motor pendiente |
| Listas inteligentes, columnas configurables, colores de forma de onda | bajo | pendiente |
| Vinyl/reverse/censor, booth, sampler | bajo (sampler de fábrica prohibido) | no |

## Análisis con librosa (para revisar)

Pipeline (`library.py`): decodifica mono a 22050 Hz con PyAV → `detect_grid`: tempo inicial con
`librosa.beat.beat_track` sobre una envolvente de ataques propia, búsqueda fina de BPM constante y fase
(prefiere BPM entero si explica igual), fase al milisegundo; **grilla v2** (`GRID_METHOD = 2`, desde
el 28/12): `offbeat_from_kick_env` decide el medio beat con la envolvente del bombo,
`downbeat_evidence` + `downbeat_from_evidence` eligen el 1 con varias pistas (subida de graves, cambio
de energía, cambios de acorde, entradas fuertes, dónde arranca la música) y la grilla se adelanta
`GRID_LAG` (23 ms) para quedar en el ataque del golpe, como rekordbox; `key_from_chroma` con
perfiles de Krumhansl-Schmuckler; `detect_energy` (relativa por quintiles de la biblioteca);
`suggest_entry_exit`.
Bajo (`bass.py`): separación, `pyin` para la altura, notas en semicorcheas, acordes por compás,
secciones y riffs.

Para revisar: medir contra los valores de rekordbox de los mismos temas (BPM, mitad/doble, fase de la
grilla en ms, downbeat, tonalidad exacta/relativa/vecina), ver la skill
`.claude/skills/analisis-vs-rekordbox`. Ideas: BPM variable (tempo map; los datos de rekordbox ya
quedan guardados), mejores perfiles de tonalidad para electrónica, downbeat más robusto.

**Línea de base (28/12, `tools/compare_rekordbox.py`, 88 temas, `ANALYSIS_VERSION = 1`):**

| Medida | Resultado |
|---|---|
| BPM igual a rekordbox | 85 de 88 (97 %); 1 cerca, 1 a la mitad (173 vs 86,5), 1 otro |
| Fase de la grilla | mediana 21 ms; 34 temas a ≤ 10 ms; **32 temas corridos medio beat** (grilla en el contratiempo) |
| Downbeat (el 1) | igual en 47 de 86 (55 %); corrido 1 beat en 22, 2 beats en 17 |
| Tonalidad | igual 48 %, relativa 3 %, vecina 11 %, **otra 38 %** |

Hoy no afecta al tocar porque los 88 temas usan la grilla y la tonalidad importadas de rekordbox
(columna `user`). Pero sin rekordbox, los temas nuevos dependen del análisis propio.

**Grilla v2 (28/12, misma medición para las dos versiones; la referencia de rekordbox ya corregida en
los M4A, ver «Línea de tiempo»).** Se ajustó con la biblioteca y se validó con otra carpeta del XML
(`Pen-Juampi`) que no se usó para ajustar. «Fase» es la distancia a la grilla de rekordbox en los
temas con el medio beat bien:

| Grupo | Temas (BPM igual) | Medio beat corrido v1 → v2 | Fase mediana v1 → v2 | Fase ≤ 10 ms | El 1 bien |
|---|---|---|---|---|---|
| Biblioteca | 88 (86) | 9 → 6 | 23,3 → **2,5 ms** | 1 → 76 de 80 | 64/77 → **77/80** |
| Otra carpeta (validación) | 133 (92) | 16 → 6 | 23,5 → **3,0 ms** | 6 → 74 de 86 | 70/76 → **81/86** |

- La fase: rekordbox pone el primer beat justo donde empieza el primer golpe del archivo (AIFF y FLAC,
  ±2 ms, 50 temas que arrancan con un golpe) y la nuestra caía 23 ms después en todos los formatos
  (la envolvente de ataques sube después del golpe). Ahora se adelanta `GRID_LAG`; un bombo sintético
  de ataque instantáneo da 14 ms, por eso `tests/test_analysis.py` tolera 15 ms.
- Mirar la energía 15 ms después del beat (`DOWNBEAT_LAG`) acertó un poco menos que 0 en los dos
  grupos: quedó en 0. Pesos iguales para las pistas, un poco peor: quedan los ajustados.
- No se subió `ANALYSIS_VERSION`: los temas ya analizados usan la grilla de rekordbox y re-analizar
  todo los deja «sin analizar» (sin forma de onda) unos 15 minutos. Los temas nuevos salen con v2 y
  llevan `"gridMethod": 2` en el análisis.
- **Tonalidad:** se probaron perfiles aprendidos de los mismos temas. Entrenados con 88 y probados en
  150 de otra carpeta: 40,9 % contra 43,0 % de Krumhansl-Schmuckler; dejando uno afuera con los 237:
  45,1 % contra 44,7 %. No mejora fuera de donde se entrena: queda Krumhansl.

## Plan de esta noche y estado

- [x] Pruebas en Chrome dentro del repo (`tests/e2e`), con controles explícitos en el piloto, servidor
      de prueba y corredor.
- [x] `AGENTS.md`, `CLAUDE.md`, este archivo, skills.
- [x] rekordbox: guardar todo el XML en la base (también temas que todavía no están en la biblioteca),
      metadatos en la biblioteca, aplicar solo al escanear temas nuevos, carpetas con AGREGAR,
      exportar con todo. Pruebas: `tests/test_rekordbox.py` (9) y `tests/e2e/library.js`.
- [x] CUE estilo CDJ, saltos de 1/2 beats, RELOOP, medidor de fase, editor de grilla
      (`tests/e2e/deck.js`). Arreglado de paso: recargar la biblioteca (pasa cada 10 s mientras se
      analizan temas) cortaba el loop/EXTENDER y movía el punto de CUE de los decks (`refreshDeck`).
- [x] Biblioteca: preescucha, historial y reproducciones, estrellas y color.
- [x] Efectos de beat por deck (`BeatFx` en `audio-engine.js`, el ROLL en `loop-worklet.js` como
      `dj-roll`; controles en la barra de los decks; el aprendizaje de mezclas los graba y repite).
      Ojo: en Chrome una realimentación con `DelayNode` suma 128 muestras por vuelta; por eso el ROLL
      es un AudioWorklet (repite el pedazo exacto) y no un delay realimentado.
- [x] Medición del análisis contra rekordbox (arriba, con números) y grilla v2 al ataque
      (`tests/test_analysis.py`). Tonalidad: se queda Krumhansl.
- [x] M4A en la línea de tiempo de la app (importar, exportar, lo ya importado) y editor de grilla sin
      saltos de compás (`tests/test_timeline.py`, `tests/e2e/deck.js`).
- [x] Pruebas de Python siempre con base temporal (`tests/base_temporal.py`), después del incidente.
- [x] `tests/e2e/looptest.js` con controles (antes solo mostraba números). El de MODO BAJO compara
      contra lo que suena en SOLO BAJO, sobre el mismo compás en loop: el bombo comparte los graves y
      la baja depende del tema (en el del setlist, unos 3 dB).
- [x] Fallas intermitentes en `looptest` y `deck` (28/12, después de reiniciar el servidor del usuario):
      eran de la medición. La grabación de `looptest` era un ScriptProcessor: con la página trabada a
      propósito daba vueltas «distintas» (0,89) con el looper perfecto; ahora graba con un AudioWorklet
      (1,00000 igual de trabada). `deck` pedía que un `seek` de 40 ms cayera a más de 20 ms; ahora se
      adelanta 70 ms y se pide que el medidor lo muestre claramente adelante.
- [x] Consola abierta (28/12, pedido del usuario: «la lista abajo para elegir con el controlador, la
      consola arriba simétrica, sin espacio vacío»): arriba la franja de temas A/B con CUE/PLAY y
      crossfader, el piloto, las ondas y los decks (botones en dos columnas, pads y loops del lado de
      adentro, espejado en B; perillas chicas con el nombre al costado); abajo el setlist en filas con
      columnas (`.setlist-cols`), que recorre la perilla BROWSE. Todo en CSS (`body.mixer-open`, con
      `display: contents` en `.app-workspace` y `order`): la vista del show no cambia. Con la consola
      abierta la tablatura queda oculta (en 1080 al 125 % ya no entraba); se ve con la consola cerrada.
      La pantalla del usuario es 1920x1080 al 125 % = 1536x704 px de CSS: ahí entran 6 temas, 15 en
      1920x1080 al 100 %. `tests/e2e/ui.js` lo mide.
- [x] Mixer en el medio (28/12, el usuario preguntó si estaban TRIM, HI, MID, LOW y CUE de los dos
      canales «como en el centro de rekordbox»: estaban, pero repartidos al costado de cada deck,
      chiquitos y no se veían). Ahora `mixer-ui.js` arma `.mx-inner` = deck A | `.mx-center` | deck B,
      y `.mx-center` = `.mx-chan-a` (TRIM/HI/MID/LOW con KILL, FILTER, CUE, fader) | master |
      `.mx-chan-b` espejado, a toda la altura: perillas de 32 px y fader de 68 px en la pantalla del
      usuario. En el deck quedan transporte y pitch. Los ajustes de salida (SALIDA, PLACA, CURVA
      X-FADER) pasaron a una ventanita que abre el engranaje del master (Esc o clic afuera la cierran):
      para el CUE en auriculares hace falta salida «split» o placa de 4 canales. Perillas y rieles de
      los faders con más contraste. Las pruebas de ui.js miden que el mixer esté en el medio, completo,
      y el engranaje.
- [x] Consola más fácil de encontrar para un DJ (29/12; el usuario pidió revisar su captura de
      rekordbox y sugerir cambios «no igual, pero más parecido y amigable», y aprobó los tres primeros).
      1) El crossfader baja al mixer, entre los dos faders de canal: `mixer-ui.js` mueve el mismo
      `.crossfader-track` (mismo `#crossfader`, con sus eventos y su MIDI) a `.mx-xf-row`, la fila de
      abajo de `.mx-center` (ahora una grilla de 3 columnas más esa fila), cuando el `body` tiene
      `mixer-open` (un MutationObserver sobre la clase), y lo devuelve a la franja del show al cerrar.
      2) Cada deck dice qué tiene: en la cabecera, título y artista (`#mx-title-X`, `#mx-artist-X`, de
      `mixer-ui.js`), el estado AL AIRE / PRÓXIMO / ENTRANDO / LISTO / SONANDO (`#mx-role-X`, lo pone
      `updateHud` de `app.js` con la misma lógica que las tarjetas del show) y el tiempo que falta en
      grande (`.mx-deck-remain`, de `deck-ui.js`; titila en rojo los últimos 30 s). La vista general
      del tema pasa a su propia fila, a lo ancho del deck. Se arregló el redondeo de `fmt`
      (`deck-ui.js`): 419,97 s salía «06:60.0».
      3) Arriba, una sola línea: con la consola abierta se ocultan las tarjetas de A y B y el BPM de la
      franja del show (están en cada deck), y CUE/PLAY con compás, frase y salida van al lado del
      piloto (`.panel-center` en fila). El piloto conserva todos sus botones, con márgenes más justos.
      En la pantalla del usuario (1536x704) la franja de arriba pasó de 123 a 55 px, la lista de 6 a 7
      temas y el fader de canal de 68 a 88 px; las ondas quedaron igual (el resto del lugar se lo
      llevaron las cabeceras de los decks). En 1366 de ancho la línea de arriba se parte en dos.
      `tests/e2e/ui.js` lo mide: cabeceras, crossfader en el mixer (y de vuelta arriba con la consola
      cerrada), una sola línea arriba y 7 temas a la vista.
- [x] CUE y PLAY grandes en cada deck (31/12, el usuario lo pidió de la lista de ideas). En
      `deck-ui.js` CUE y PLAY van juntos en `.dk-big` (CUE arriba de PLAY, como en las bandejas) y
      SYNC/nudge, IN/OUT/saltos y ECO/REV en `.dk-btns`, tres renglones más altos. En la consola el
      `.dk-transport` es una grilla de 3 columnas: `.dk-big` a toda la altura del lado de afuera,
      `.dk-btns` y pads/loops hacia el mixer (espejado en B). Luces como las del WeGO3
      (`controller.js`): PLAY en verde mientras suena (`.active`) y CUE en naranja con el deck parado
      y un tema cargado (`.lit`, de `updateButtons`); mientras se mantiene CUE, naranja lleno
      (`.active`). En la pantalla del usuario (1536x704) CUE y PLAY miden 65x54 px (antes 80x22), los
      pads 38x25 (antes 48x25) y la lista sigue en 7 temas; en 1920x940 100x58 px y 16 temas, en
      1366x650 56x54 px, todo a la vista (el pitch queda más angosto, como antes). `tests/e2e/ui.js`
      mide tamaño, lugar y luces, y hace clic en PLAY del deck B para arrancarlo y pararlo.
- [x] Arranque lento (31/12, el usuario pidió arreglarlo): si la biblioteca llegaba después de los
      2,5 s que espera `loadInitialDecks`, los decks cargaban el audio original (sin stems: MODO BAJO
      solo bajaba los graves) y con la grilla supuesta (BPM del CSV y offset 0: entrada y CUE corridos,
      en algunos temas del setlist hasta 2,7 s), y nada los recargaba. Ahora `loadOnDeck` anota en
      `blindLoad` lo que cargó sin la biblioteca (posición y CUE) y, cuando llega, `onLibraryLoaded`
      llama a `reloadBlind`: pasa al audio de stems (`openSource`, que arranca en la posición aunque le
      den PLAY mientras carga) y lo deja en la entrada con la grilla verdadera, salvo que el usuario lo
      haya movido (posición o CUE: se respetan). Cambiar el `src` vuelve `playbackRate` a 1 en Chrome
      (medido): el tempo del deck lo repone `applySource` (ver el punto siguiente). Si el deck ya
      sonaba no se corta: el evento `pause` lo reintenta 700 ms después (no con el CUE mantenido).
      PLAY general apretado durante la espera ya no carga a ciegas: avisa «CARGANDO» y arranca en
      `loadInitialDecks` (`playWhenLoaded`).
      Prueba nueva `tests/e2e/arranque.js` (biblioteca demorada por intercepción, 20 controles).
- [x] Tempo al cargar otro tema (31/12, encontrado al hacer el arranque lento; ya pasaba antes): al
      cargar otro tema en un deck, `load()` vuelve `playbackRate` a 1 (Chrome lo hace en el momento,
      dentro de `load()`) pero `engine.deck(id).state.pitch` quedaba como estaba: el tema nuevo sonaba
      a su tempo original y la pantalla (pitch, BPM) mostraba el anterior (medido: +2 % en pantalla,
      1,00 en el reproductor). Ahora `applySource` (`app.js`), justo después de `load()`, repone
      `ed.playAt(ed.getRate())`: el tema nuevo va al tempo del deck, como el pitch de un CDJ, que queda
      donde lo dejaste (0 % lo vuelve al original). Sin evento `change` (no es un movimiento tuyo: no
      lo graba el aprendizaje de mezclas). La velocidad puesta después de `load()` se mantiene hasta
      que carga y al sonar, y `preservesPitch` (keylock) sobrevive al cambio de `src` (medido). Vale
      para todo lo que carga un tema (setlist, biblioteca, LOAD del controlador, el cambio a stems del
      arranque lento y la vuelta al original si el de stems no abre). El piloto igual fija el tempo
      del que entra en cada mezcla. `tests/e2e/deck.js` suma 3 controles: +2 % y cargar otro tema
      (reproductor 1,02 como la pantalla, keylock igual), velocidad medida mientras suena (1,0201; con
      el código viejo daba 1,00) y 0 % lo vuelve a 1.
- [ ] Ideas de interfaz sugeridas el 29/12 que quedaron para después: nombres HOT CUE / LOOP / SALTO
      sobre cada grupo de botones y el tamaño del salto junto a ‹ ›; pestañas SETLIST / BIBLIOTECA / PLAYLISTS / HISTORIAL
      en la lista de abajo (lo que se carga de afuera del setlist entra como próximo); arrastrar un tema
      a un deck para cargarlo («Arrastrá un tema acá» en el deck vacío); puntito de compatibilidad en
      cada fila del setlist; la hora real arriba; un «?» con los atajos de teclado. Lo que no se copia
      de rekordbox: el plato redondo, sus colores, sus íconos y las letras de sus pads.
- [x] Grillas corregidas a mano en la biblioteca del usuario (28/12, con su OK, por
      `POST /api/track/<id>`; respaldo antes en `respaldo/library-antes-de-grillas-28-12.db`):
      Rockka - Lost in Akrabah 0,25 / 121 (la de rekordbox), GMJ, Matter - Verticality 0,039 / 121
      (rekordbox), Animals 0,192 / 128 (análisis nuevo; la de rekordbox está en el contratiempo). Las
      hojas de bajo se rehicieron solas. Lección para `_rekordbox_grid_is_better`: en Rockka la grilla
      vieja de la app, corrida casi medio beat, sacaba más `kick_alignment` (46 % contra 27 %) porque
      los ataques graves incluyen platillos y bajo en el contratiempo; medido solo en la banda del bombo
      (35–100 Hz) el bombo cae en la de rekordbox (a 12 ms) y la de la app queda a 231 ms. Antes de
      decidir entre grillas, mirar la fase del bombo solo.
- [ ] Pendiente del usuario: el cue A de Animals vino de la grilla de rekordbox y cae entre dos beats
      (moverlo a mano); Creep y Touch Me tienen BPM variable (3 y 15 TEMPO) y ninguna grilla fija les
      calza; Running Out no tiene cue A (ya era así antes del 28/12).
- [ ] Pendiente: slip para hot cues, loops de menos de 1 beat, BPM variable en el motor, MP3 con
      encabezado LAME (ver «Datos de rekordbox»).
- [ ] Pendiente: con la compu muy cargada (31/12: el Chrome del usuario usaba más de un núcleo) la
      página tardó de 10 a 40 s en cargar y fallaron pruebas de tiempos: MODO BAJO al arrancar en
      ui.js (la biblioteca llegaba tarde y el deck A quedaba sin stems; arreglado el mismo día, ver
      «Arranque lento»), la preescucha del CUE en deck.js y el carril del crossfader en learn.js
      (29 puntos). Con la versión anterior fallaba igual (prueba A/B) y con la compu tranquila pasa
      todo. Si learn.js falla a la mitad, deja una mezcla en la base de prueba: reiniciar
      `servidor.js` (copia nueva) antes de volver a correrla. Otra vez el 31/12 a la noche, con el
      arreglo del tempo (el Chrome del usuario usaba más de dos de los cuatro núcleos): además de esas
      dos, fallaron 3 controles de tiempos de `arranque.js` (la página tardaba tanto que la biblioteca
      demorada 5 s llegaba antes de la carga a ciegas; el motor de audio casi no avanzaba en los
      primeros segundos, así que las ganancias del bajo separado no llegaban a su valor; y la
      demorada 1,5 s llegaba después de los 2,5 s de espera). Prueba A/B con la misma carga
      (arranque, deck y learn): las mismas fallas con el código anterior. Idea: que `arranque.js`
      espere a que el audio ande antes de medir, y que avise «compu cargada» en vez de fallar cuando
      la demora no fue la que buscaba.
