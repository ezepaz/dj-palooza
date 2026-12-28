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

| Prueba | Qué cubre |
|---|---|
| `smoke.js` | Carga sin internet, setlist, decks, HUD. |
| `ui.js` | MODO BAJO con ganancias reales, HUD de bajo, hoja para imprimir, VJ, flujo del show, biblioteca, atajos. |
| `midi.js` | WeGO3 simulado: cada control, luces, toma suave, jog. |
| `pilot.js` | Piloto: mezcla por frase (entrada, fase, graves), EXTENDER sin cortes, SALTAR, MEZCLAR YA, control manual, ECO. |
| `learn.js` | Mezcla a mano por MIDI → se aprende → el piloto la repite igual; tomar el control, PROBAR, olvidar. `node learn.js 4 solo-aprender` hace solo la primera parte. |
| `diag.js` | Fase en dos mezclas seguidas (con el tempo volviendo a su lugar). |
| `looptest.js` | Looper sin cortes, stems y modo bajo. |
| `deck.js` | Decks como en cabina: CUE mantenido (mouse, tecla Z, WeGO3), CUE + PLAY, RELOOP, salto de 1 beat, medidor de fase, editor de grilla (se guarda y se deshace), recargar la biblioteca sin perder loop ni CUE. |
| `library.js` | Biblioteca: lo guardado de rekordbox, género y estrellas, color, búsqueda, agregar y sacar una carpeta de rekordbox, exportar XML. Va última porque suma temas a la copia de prueba (y después los saca). |
| `e2e.js`, `e2e2.js`, `early.js`, `diag-eco.js` | Diagnóstico y casos viejos (`correr.js --todas`). |
