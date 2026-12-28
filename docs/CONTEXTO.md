# Contexto, decisiones y plan

Última actualización: 2026-12-28. Para las reglas y la arquitectura, ver [AGENTS.md](../AGENTS.md).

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
| Más efectos (delay, flanger, phaser, crush, roll) con dry/wet y tiempo en beats | medio | si da el tiempo |
| Slip | medio | si da el tiempo |
| BPM variable (grilla con varios tempos) | bajo para electrónica | datos guardados; motor pendiente |
| Listas inteligentes, columnas configurables, colores de forma de onda | bajo | pendiente |
| Vinyl/reverse/censor, booth, sampler | bajo (sampler de fábrica prohibido) | no |

## Análisis con librosa (para revisar)

Pipeline (`library.py`): decodifica mono a 22050 Hz con PyAV → `detect_grid`: tempo inicial con
`librosa.beat.beat_track` sobre una envolvente de ataques propia, búsqueda fina de BPM constante y fase
(prefiere BPM entero si explica igual), fase al milisegundo; `fix_offbeat` con golpes de bombo;
`detect_downbeat` con la energía grave por compás; `detect_key` con cromas y perfiles de
Krumhansl-Schmuckler; `detect_energy` (relativa por quintiles de la biblioteca); `suggest_entry_exit`.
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
(columna `user`). Pero sin rekordbox, los temas nuevos dependen del análisis propio: hay que arreglar
el medio beat (`fix_offbeat`), el downbeat y la tonalidad.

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
- [ ] Efectos nuevos y slip (si da el tiempo).
- [ ] Medición del análisis contra rekordbox (informe con números).
