// Corre las pruebas en Chrome real, una por una, contra el servidor de prueba (node servidor.js)
// y muestra solo el resumen: qué pasó, qué falló y los errores de la página.
//   node tests/e2e/correr.js                 → las de siempre
//   node tests/e2e/correr.js pilot learn     → solo esas
//   node tests/e2e/correr.js --todas         → también las de diagnóstico
const { spawnSync } = require('child_process');
const path = require('path');

const BASICAS = ['smoke', 'arranque', 'ui', 'midi', 'pilot', 'learn', 'diag', 'looptest', 'deck', 'fx', 'library'];
const EXTRA = ['e2e', 'e2e2', 'early', 'diag-eco'];
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const suites = args.length ? args : process.argv.includes('--todas') ? BASICAS.concat(EXTRA) : BASICAS;

let failed = 0;
const t0 = Date.now();
for (const name of suites) {
    const file = path.join(__dirname, name.endsWith('.js') ? name : name + '.js');
    const t = Date.now();
    const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 12 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
    const out = (r.stdout || '') + (r.stderr || '');
    const lines = out.split(/\r?\n/);
    const fails = lines.filter(l => /^(FALLA|FALLO)\b/.test(l) || /^\d+ FALLAS?$/.test(l.trim()));
    const errLine = lines.filter(l => /^errores( de la página)?:/.test(l)).pop() || '';
    const oks = lines.filter(l => /^OK /.test(l)).length;
    const ok = r.status === 0 && !fails.length;
    if (!ok) failed++;
    console.log(`${ok ? 'PASA ' : 'FALLA'} ${name.padEnd(9)} ${String(oks).padStart(3)} controles OK · ${((Date.now() - t) / 1000).toFixed(0)} s${r.status !== 0 ? ` · salida ${r.status}` : ''}`);
    fails.forEach(l => console.log('      ' + l));
    if (errLine && !/\[\]\s*$/.test(errLine)) console.log('      ' + errLine.slice(0, 400));
    if (!ok && !fails.length) console.log(lines.filter(Boolean).slice(-8).map(l => '      ' + l).join('\n'));
}
console.log(`\n${failed ? `${failed} prueba(s) con fallas` : 'TODO OK'} · ${((Date.now() - t0) / 60000).toFixed(1)} min`);
process.exit(failed ? 1 : 0);
