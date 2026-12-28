// Configuración común de las pruebas en Chrome real.
// DJ_BASE: dirección del servidor de prueba (nunca el tuyo de siempre en el 8000).
// CHROME_PATH: ruta de Chrome o Edge si no está en el lugar de siempre.
const fs = require('fs');

const CANDIDATES = {
    win32: ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'],
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
    linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
};

const CHROME = process.env.CHROME_PATH || (CANDIDATES[process.platform] || []).find(p => fs.existsSync(p)) || 'chrome';
const BASE = process.env.DJ_BASE || 'http://localhost:8010';

module.exports = { BASE, CHROME };
