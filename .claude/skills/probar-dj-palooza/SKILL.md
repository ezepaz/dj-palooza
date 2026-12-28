---
name: probar-dj-palooza
description: Probar cambios de DJ Palooza en Chrome real sin tocar el servidor ni la base del usuario. Usar después de cualquier cambio en JS, CSS o Python, antes de cada commit, y para ver la app funcionando.
---

# Probar DJ Palooza

El usuario tiene su `python server.py` corriendo en el **puerto 8000** con su `library.db`. **Nunca lo
pares ni lo reinicies.** Todo se prueba en el **8010** con una copia de la base.

## 1. Servidor de prueba

```bash
npm install --prefix tests/e2e        # una vez (puppeteer-core)
node tests/e2e/servidor.js            # copia library.db a <temp>/dj-palooza-prueba y levanta el 8010
```

Dejalo corriendo en segundo plano y esperá la línea `LISTO: http://localhost:8010`. Toma los cambios de
Python solo al arrancar: si cambiás `server.py`, `library.py`, etc., cortalo (solo ese proceso) y
levantalo de nuevo. `--mantener` reutiliza la copia anterior de la base. El análisis queda en pausa
(`DJ_PALOOZA_ANALYZE=0`) para que no compita con el audio.

## 2. Pruebas

```bash
node tests/e2e/correr.js              # smoke, ui, midi, pilot, learn, diag, looptest (~20 min)
node tests/e2e/correr.js pilot learn  # algunas
node tests/e2e/correr.js --todas      # también las de diagnóstico
```

Cada prueba imprime `OK`/`FALLA` por control y la lista de errores de la página; el corredor resume.
Qué cubre cada una: ver `tests/e2e/README.md`. Para una función nueva, escribí su prueba en
`tests/e2e/<nombre>.js` copiando el arranque de `learn.js` (abre la app, espera la biblioteca, PLAY con
un click real) y sumala a `BASICAS` en `correr.js`.

Python: `python -m py_compile *.py` y, si existen, `python -m unittest discover -s tests`.

## 3. Antes de commitear

- Todas las pruebas en `PASA`, sin errores de la página.
- Las medidas del piloto dentro de los límites: entrada a menos de 30 ms del compás, fase p50 < 4 ms.
- Nada de datos del usuario en el commit: `library.db`, `cache/`, `export-recordbox.xml`, `respaldo/`.
- Al terminar, pará el servidor de prueba (solo ese proceso).
