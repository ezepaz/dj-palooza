// Servidor de prueba: copia library.db a una carpeta temporal y levanta server.py en otro
// puerto (8010), con el análisis en pausa. Tu servidor de siempre (8000) y tu base no se tocan.
//   node tests/e2e/servidor.js            → copia nueva de library.db y servidor en el 8010
//   node tests/e2e/servidor.js --mantener → reutiliza la copia anterior (conserva lo que guardaron las pruebas)
// Se corta con Ctrl+C (o matando el proceso).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = parseInt(process.env.DJ_TEST_PORT || '8010');
if (PORT === 8000) { console.error('El 8000 es el servidor de siempre: usá otro puerto para probar.'); process.exit(1); }
const DIR = path.join(os.tmpdir(), 'dj-palooza-prueba');
const DB = path.join(DIR, 'library.db');

fs.mkdirSync(DIR, { recursive: true });
const keep = process.argv.includes('--mantener') && fs.existsSync(DB);
if (!keep) {
    const src = path.join(ROOT, 'library.db');
    if (fs.existsSync(src)) fs.copyFileSync(src, DB);
    else if (fs.existsSync(DB)) fs.unlinkSync(DB); // sin biblioteca: arranca vacía
}
console.log(`Base de prueba: ${DB}${keep ? ' (la anterior)' : ''}`);

const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const child = spawn(py, ['server.py'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { DJ_PALOOZA_PORT: String(PORT), DJ_PALOOZA_ANALYZE: '0', DJ_PALOOZA_DB: DB }),
    stdio: ['ignore', 'pipe', 'pipe'],
});
const quiet = process.argv.includes('--silencio');
child.stdout.on('data', d => { if (!quiet) process.stdout.write(d); });
child.stderr.on('data', d => { if (!quiet) process.stderr.write(d); });
child.on('exit', code => { console.log(`server.py terminó (${code})`); process.exit(code || 0); });
const stop = () => { try { child.kill(); } catch (e) { /* ya terminó */ } };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Aviso cuando responde
const t0 = Date.now();
(function poll() {
    http.get(`http://localhost:${PORT}/api/mixes`, res => {
        res.resume();
        if (res.statusCode === 200) console.log(`LISTO: http://localhost:${PORT} (PID de server.py: ${child.pid})`);
        else setTimeout(poll, 500);
    }).on('error', () => { if (Date.now() - t0 < 60000) setTimeout(poll, 500); else console.error('El servidor no respondió en 60 s'); });
})();
