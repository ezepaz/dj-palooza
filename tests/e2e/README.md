# Pruebas en Chrome real

Abren la app en Chrome (sin ventana) contra el **servidor de prueba** y la manejan como un DJ: clicks,
teclado y un WeGO3 simulado por MIDI. Miden lo que importa al tocar (entrada al compás, fase entre
decks, cortes en los loops) y fallan si algo se sale de los límites.

```bash
npm install --prefix tests/e2e     # una vez
node tests/e2e/servidor.js         # 8010 con una copia de library.db; dejalo corriendo
node tests/e2e/correr.js           # todas (resumen)
node tests/e2e/pilot.js            # una, con todo el detalle
```

Necesitan la biblioteca analizada del usuario (temas del setlist con grilla, tonalidad y stems de bajo).
`DJ_BASE` cambia la dirección del servidor y `CHROME_PATH` la de Chrome/Edge (ver `env.js`).
Cada prueba guarda su perfil de Chrome en `profile-*` (no va a git).

Para grabar lo que suena, usá un AudioWorklet que marque cada pedazo con su cuadro (`currentFrame`),
como `looptest.js`; nunca un ScriptProcessor. Ese corre en el hilo de la página, y si la página se
demora pierde o mezcla pedazos: la medición falla aunque el audio esté bien. Las mediciones que
dependen de la demora del navegador (un salto con `seek`, por ejemplo) piden un margen ancho, no un
número exacto.

| Prueba | Qué cubre |
|---|---|
| `smoke.js` | Carga sin internet, setlist, decks, HUD. |
| `arranque.js` | Arranque lento (la biblioteca llega tarde): los decks cargan igual y, cuando llega, pasan al bajo separado y a su compás de entrada con la grilla verdadera; lo que moviste antes (posición, CUE, tempo) se respeta; si ya sonaba no se corta y se arregla al pararlo; PLAY apretado mientras espera arranca apenas carga. |
| `ui.js` | MODO BAJO con ganancias reales, HUD de bajo, hoja para imprimir, VJ, flujo del show, biblioteca, consola abierta con la lista abajo (en 1920x1080 al 125 % y en 1600x1000: nada cortado, BROWSE deja el tema a la vista), mixer en el medio con los dos canales completos y el engranaje de la salida de audio, cada deck con título, artista, estado y tiempo que falta, CUE y PLAY grandes en cada deck (lugar, luces y clic en PLAY), crossfader abajo del mixer (y arriba con la consola cerrada), arriba una sola línea con el piloto, atajos. |
| `midi.js` | WeGO3 simulado: cada control, luces, toma suave, jog. |
| `pilot.js` | Piloto: mezcla por frase (entrada, fase, graves), EXTENDER sin cortes, SALTAR, MEZCLAR YA, control manual, ECO. |
| `learn.js` | Mezcla a mano por MIDI → se aprende → el piloto la repite igual; tomar el control, PROBAR, olvidar. `node learn.js 4 solo-aprender` hace solo la primera parte. |
| `diag.js` | Fase en dos mezclas seguidas (con el tempo volviendo a su lugar). |
| `looptest.js` | Looper sin cortes: sin huecos, cada vuelta igual a la anterior, también justo después de un salto; avisa aparte si la grabación de la prueba perdió algo. MODO BAJO saca lo que suena en SOLO BAJO (medido sobre el mismo compás en loop), SOLO BAJO saca lo demás, el eco sigue al pausar. |
| `deck.js` | Decks como en cabina: CUE mantenido (mouse, tecla Z, WeGO3), CUE + PLAY, RELOOP, SLIP, salto de 1 beat, medidor de fase, editor de grilla (se guarda y se deshace; corrida antes del arranque no salta un compás), recargar la biblioteca sin perder loop ni CUE, tema cargado en un deck con el tempo cambiado (suena a ese tempo, medido). |
| `fx.js` | Efectos de beat: apagados no tocan el sonido (muestra por muestra), FLANGER, PHASER, CRUSH, TRANS a tempo y en la grilla, ROLL que repite el pedazo exacto y deja el tema donde iba, cola del PING-PONG, ON tocado/mantenido, división y cantidad. |
| `library.js` | Biblioteca: lo guardado de rekordbox, género y estrellas, color, búsqueda, agregar y sacar una carpeta de rekordbox, exportar XML. Va última porque suma temas a la copia de prueba (y después los saca). |
| `e2e.js`, `e2e2.js`, `early.js`, `diag-eco.js` | Diagnóstico y casos viejos (`correr.js --todas`). |
