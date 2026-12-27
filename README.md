# DJ Palooza

App para tocar sets en vivo con un **Pioneer DDJ-WeGO**, con **piloto automático**, y para
**improvisar bajo encima de la música** con tablaturas claras. Tiene la lógica de dj-palooza
(capas Textura/Cimiento/Puente, energía, saltos de BPM, notas teatrales) con motor de audio,
decks, mixer y biblioteca propios. No depende de software DJ externo ni de internet.

## Cómo correrla

```bash
pip install -r requirements.txt     # la única vez que hace falta internet
python server.py
```

Abrí `http://localhost:8000` en **Chrome o Edge**. El audio arranca con el primer PLAY.

- **Controlador:** enchufá el DDJ-WeGO por USB (antes o después de abrir la página; no hace falta
  driver). La primera vez Chrome pregunta si la página puede usar **dispositivos MIDI**: *Permitir*.
  Si lo negaste: candado de la barra de direcciones → *Dispositivos MIDI* → *Permitir*, y después
  *Reintentar* en el monitor (clic en el indicador del controlador, arriba).
- **Sin internet:** tipografías e íconos vienen en `vendor/`; la página no pide nada afuera.
- **Ventana minimizada o tapada:** el audio, el piloto, los loops y SYNC siguen andando.
- **Carpetas de música:** por defecto `~/Music/dj-palooza` y `audio/`. Para usar otras, definí
  `DJ_PALOOZA_MUSIC` (varias carpetas separadas por `;` en Windows).
- **Puerto:** `DJ_PALOOZA_PORT` (por defecto 8000). `DJ_PALOOZA_ANALYZE=0` no analiza al arrancar.
- Al arrancar, el servidor analiza en segundo plano los temas nuevos: BPM y grilla, tonalidad,
  energía, secciones, y para el bajo separa los stems y transcribe la línea de bajo. Todo queda en
  `library.db` y `cache/` (los stems en `cache/stems/`). Ninguno de los dos se sube a git.

## La pantalla

- **Izquierda:** el setlist (capa, energía, BPM, tonalidad; ⚠ si la salida del CSV está después
  del final del archivo; IMPRO ×4; deck donde está cargado), las marcas IN/OUT del tema elegido
  (⌖ marca en la posición actual) y el flujo del show (*Retrasar* / *Adelantar* la explosión).
- **Centro:** los dos decks con CUE/PLAY, BPM, compás, frase y salida, el crossfader, el piloto
  automático, el **HUD de bajo** y las notas teatrales del tema.
- **CONSOLA** (`M`): decks completos con formas de onda, hot cues, loops y el mixer.
  **BIBLIOTECA** (`L`). **VJ** (`V`): visuales a pantalla completa para proyectar.

## Piloto automático

Mezcla el setlist solo. Calcula cuándo arrancar para que el tema que entra llegue a su compás de
entrada justo cuando el que sale llega a su compás de salida, siempre en frases de 4 compases.

- **Estilos** (en AUTO los elige solo):
  - **MEZCLA:** tempo y fase sincronizados; el crossfader recorre la intro del que entra (8 o 16 compases).
  - **FILTRO:** cuando las tonalidades chocan, el que entra arranca filtrado y se abre de a poco.
  - **ECO:** si los BPM están muy lejos, el que sale se va con un eco a tempo y el otro entra en el
    compás justo, a su tempo.
  - **CORTE:** cambio seco en el compás (manual).
  - **COMO VOS:** repite tus mezclas (ver abajo).
- **Opciones:** COMP. (largo de la mezcla), EXT. (compases del EXTENDER), SEGUIR (al terminar el
  setlist agrega temas compatibles), GRAVES (intercambio de graves a mitad de la mezcla), TEMPO
  (después de la mezcla vuelve despacio al tempo original del tema).
- **EXTENDER** (`E`): repite la frase que suena, sin cortes, hasta que lo apretás de nuevo; ahí
  termina la frase y sigue el tema. Es para estirar un groove mientras improvisás.
- **MEZCLAR YA** (`Y`): mezcla en el próximo bloque de 16 beats (4 en ECO y CORTE).
- **SALTAR:** el próximo tema pasa al final del setlist.
- **Tomar el control:** si movés el crossfader durante una mezcla, el piloto te la deja a vos.
- Los temas *Parties* se estiran solos ×4 para improvisar; *Animals* es la explosión del show.
- Si la salida del CSV cae después del final del archivo, usa la salida analizada o el último compás.

## El piloto aprende tus mezclas

Mezclá a mano (con el WeGO3 o en pantalla, con el piloto apagado) y el piloto aprende cómo lo
hacés, sin explicarle nada. Después la repite él.

- **APRENDER** (prendido de entrada): mientras mezclás, la línea del piloto dice
  *● APRENDIENDO TU MEZCLA*. Graba desde el compás en el que empieza a escucharse el que entra
  hasta que el que sale deja de escucharse, más lo que sigas tocando en el que quedó (hasta 8
  compases). Todo queda medido en beats, no en segundos:
  - crossfader, faders, EQ, kills, filtro, eco, reverb y loops;
  - cuántos compases antes de la salida arrancaste;
  - desde qué compás entró el otro;
  - si estaban sincronizados.

  Los dos temas tienen que estar analizados. Si los dos suenan juntos más de 64 compases, no se
  guarda.
- **Cómo la usa:**
  - Con ESTILO **Como vos**, en cada pase usa tu mezcla más parecida: compara la diferencia de
    BPM, las tonalidades y la energía, y si ya mezclaste ese mismo par, usa esa.
  - Con **Automático** la usa solo si se parece bastante; si no, mezcla a su manera.
  - Si tenés varias parecidas, las va rotando. Si no entra en lo que queda del tema, la hace a
    la mitad o a un cuarto del largo.
- **Cómo la repite:** el que sale se mueve relativo a como estaba (si lo tenías más bajo, sigue
  más bajo); el que entra hace exactamente lo tuyo, en el mismo beat, con la misma precisión de
  entrada y fase que las mezclas automáticas.
- **Tomar el control:** si tocás algo de lo que está moviendo, te deja la mezcla a vos.
- **MIS MEZCLAS** (el birrete con el número, al lado de APRENDER): la lista de lo aprendido, con
  un resumen como *8 comp. · crossfader · graves en el compás 5*.
  - **PROBAR** la hace ya, en el próximo bloque de 4 compases (anda con el piloto apagado).
  - El tilde decide si el piloto la puede usar.
  - El tacho la olvida (dos clics).
- Lo que mezcla el piloto no se aprende. Las mezclas se guardan en `library.db`, así que después
  de actualizar hay que reiniciar `server.py`; si no, la lista lo avisa.

## Bajo en vivo

- **MODO BAJO:** saca el bajo original del tema (stems separados) para que lo toques vos. El
  control de al lado deja un poco del original si querés guía. Si el tema todavía no tiene stems,
  recorta los graves.
- **SOLO BAJO:** se escucha solo el bajo original, para sacarlo de oído.
- **HUD:** tonalidad (en castellano y cifrada), escala y pentatónica, acorde actual y el próximo
  con cuántos compases faltan, la tablatura que corre con las notas que vienen y el mástil con las
  notas de la escala y del acorde.
- **Opciones del HUD:** 4 o 5 cuerdas, DO RE MI o C D E, cuántos compases se ven, tamaño,
  mástil sí/no y qué deck sigue (AUTO sigue al que más se escucha; en una mezcla del piloto pasa
  al que entra a mitad de camino).
- **Hoja para imprimir:** todo el setlist con tonalidad, escala, secciones con sus acordes y los
  riffs en tablatura.

## Pioneer DDJ-WeGO3

| Control | Acción | Con SHIFT |
|---|---|---|
| PLAY | Play / pausa | |
| CUE | Cue | Volver al inicio |
| SYNC | Sincronizar con el otro deck | Tempo original |
| Rueda (jog) | Sonando: empujar o frenar (como un vinilo). Parado: buscar | Búsqueda rápida |
| TEMPO | Tempo del deck | |
| LOOP | Loop de 1 compás / salir | EXTENDER |
| ½ y ×2 | Achicar o agrandar el loop | Saltar compases atrás / adelante |
| HOT CUE 1–4 | Marcar o ir | Borrar |
| Pads SAMPLER 1–4 | EXTENDER · MEZCLAR YA · SALTAR · MODO BAJO | PILOTO · eco de salida · salto −4 · salto +4 |
| FX 1 · 2 · 3 | ECO · REVERB · MODO BAJO | Eco de salida · SOLO BAJO · PILOTO |
| BROWSE (girar) | Recorrer el setlist | De a 5 |
| BROWSE (apretar) | Cargar como próximo | Abrir la biblioteca |
| LOAD A / B | Cargar el tema elegido en ese deck | |
| Crossfader, faders, EQ de 3 bandas | Mezcla (con resolución de 14 bits) | |
| CUE de auriculares A / B | Preescucha | |

- **Luces:** PLAY, CUE, SYNC, LOOP, hot cues, pads (EXTENDER, mezcla en curso, MODO BAJO) y FX.
- **Toma suave:** si el piloto o SYNC movieron un fader o una perilla, el control físico toma el
  mando recién cuando lo llevás hasta la posición actual (el monitor lo avisa). Así nada salta.
- **Monitor MIDI:** clic en el indicador del controlador. Muestra cada mensaje y qué hizo.
- **MIDI LEARN** (en la consola) tiene prioridad sobre este mapa: sirve para cambiar cualquier
  botón o para usar otro controlador.

## Atajos de teclado

| Tecla | Acción |
|---|---|
| `Espacio` | Play / pausa del set |
| `P` | Piloto automático |
| `E` | EXTENDER |
| `Y` | MEZCLAR YA |
| `V` | VJ (`Esc` sale) |
| `M` | Consola |
| `L` | Biblioteca (`Esc` borra la búsqueda y después cierra; `Enter` carga el tema elegido) |
| `Z` / `X` | Cue / play del deck A |
| `N` / `B` | Cue / play del deck B |
| `1`–`8` | Hot cues del deck A (`Shift`: deck B) |
| `Q` | Quantize |

## El setlist (`setlist.csv`)

Columnas: Track, Artista, Tipo (Textura/Cimiento/Puente), E (energía), BPM, Clave Armónica,
Entrada y Salida (en compases), Notas Teatrales/Visuales e **ID Biblioteca** (enlaza cada tema con
su archivo; los archivos con el ID de YouTube entre corchetes en el nombre se enlazan solos).

- **GUARDAR** escribe el CSV; **ANALIZAR** vuelve a analizar el tema elegido.
- Antes, cada GUARDAR volvía a multiplicar ×4 la salida de *Parties* y le sumaba texto. Ahora la
  improvisación ×4 se calcula aparte y los valores ya multiplicados se recuperan solos.

## Biblioteca

Colección, setlist, playlists y sets, con filtros, compatibilidad armónica y armado de sets con las
reglas de dj-palooza.

- **Tipo y energía:** clic en un tema ya seleccionado para cambiarlos.
- **BPM y tonalidad:** `Shift`+clic para corregirlos a mano (la tablatura se vuelve a calcular).

## rekordbox (opcional)

dj-palooza no necesita rekordbox. Si lo tenés, podés aprovechar su trabajo con su XML oficial,
sin tocar su base interna. Los botones están en la barra lateral de la biblioteca.

- **Importar XML:** en rekordbox, *File → Export Collection in xml format*; después elegí ese
  archivo. Trae BPM y beatgrid, tonalidad, hot cues y playlists, y enlaza los temas por ruta o
  por nombre de archivo. **Revertir importación** vuelve al análisis propio.
- **Exportar XML:** la playlist o el set abierto (o toda la colección) en formato rekordbox, con
  beatgrid, tonalidad, hot cues y los compases IN/OUT como memory cues.

## Detalles técnicos

- **Precisión:** el piloto hace entrar el tema a pocos milisegundos del compás, y SYNC mantiene
  la fase entre los decks típicamente en 1 a 3 ms (medido en Chrome con temas reales).
- **Keylock en Chrome:** con keylock, Chrome toca como velocidad 1 exacta todo lo que esté a
  menos de ~0,15 % de 1, y al entrar en su modo de estiramiento el audio salta unos 20 ms. Por eso,
  si un deck está a su tempo original, las correcciones de SYNC y los empujes de la rueda usan
  remuestreo (el tono se corre apenas, mientras dura la corrección), y si está lejos de su tempo
  original, las correcciones nunca cruzan esa zona.
- **Loops sin cortes:** un AudioWorklet graba lo que suena (72 s por deck) y repite la frase
  exacta. Si el tempo venía cambiando justo antes, la primera vuelta es un salto en fase y desde
  la segunda es sin cortes.
- Las demoras del navegador (arranque y saltos) se miden solas y se guardan en el navegador.

## Archivos

| Parte | Archivos |
|---|---|
| Página y estilos | `index.html`, `index.css`, `vendor/` |
| Motor de audio (Web Audio): EQ con kill, filtro, pitch con keylock, crossfader con curvas, cue por auriculares, limitador, grabación, stems, MODO BAJO | `audio-engine.js` |
| Loops sin cortes (AudioWorklet) | `loop-worklet.js` |
| Decks: formas de onda, grilla, SYNC con corrección de fase, hot cues, loops, eco y reverb | `deck-ui.js` |
| Mixer | `mixer-ui.js` |
| Setlist, transporte, flujo del show, notas | `app.js` |
| Piloto automático | `autopilot.js` |
| El piloto aprende tus mezclas (grabación, elección y reproducción) | `mix-learn.js` |
| Pioneer DDJ-WeGO3 (mapa, luces, toma suave, monitor) | `controller.js` |
| MIDI LEARN | `midi-learn.js` |
| HUD de bajo, tablaturas y hoja para imprimir | `bass-ui.js` |
| VJ | `vj.js` |
| Biblioteca | `library-ui.js` |
| Análisis y base de datos | `library.py` |
| Stems y transcripción del bajo | `bass.py` |
| Armado de sets | `set_builder.py` |
| XML de rekordbox | `rekordbox_xml.py` |
| Servidor y API | `server.py` |

Los scripts viejos (export a MP3, generadores de PDF de tablaturas, solvers del orden, descargas
de YouTube, `analyzer_engine.py`, `automix_engine.py`, etc.) se sacaron porque la app ya hace todo
eso. Siguen en el historial de git: `git show ffd18ae:nombre_del_archivo`.
