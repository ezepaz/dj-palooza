// PLAY apretado antes de que termine de cargar (biblioteca y decks)
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required'], userDataDir: path.join(__dirname, 'profile-early') });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.evaluateOnNewDocument(() => { localStorage.setItem('dj_palooza_active_track', '0'); navigator.requestMIDIAccess = () => Promise.resolve({ inputs: new Map(), outputs: new Map() }); });
    // Respuesta lenta de la biblioteca: simula un servidor ocupado
    await page.setRequestInterception(true);
    page.on('request', r => { if (r.url().includes('/api/library')) setTimeout(() => r.continue(), 3000); else r.continue(); });
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await sleep(300);
    const st0 = await page.evaluate(() => ({ app: !!window.djApp, lib: window.djLibrary ? djLibrary.all().length : -1, a: document.getElementById('local-player-a').readyState }));
    await page.keyboard.press('Space');
    console.log('PLAY apretado con:', JSON.stringify(st0));
    let ok = false;
    for (let i = 0; i < 40; i++) { await sleep(250); ok = await page.evaluate(() => window.djDecks && (djDecks.isPlaying('A') || djDecks.isPlaying('B'))); if (ok) { console.log('sonando a los', ((i + 1) * 0.25).toFixed(2), 's'); break; } }
    const st = await page.evaluate(() => ({ status: document.getElementById('status-text').textContent, flash: (document.getElementById('app-flash') || {}).textContent }));
    console.log(ok ? 'OK: arrancó solo cuando terminó de cargar' : 'NO ARRANCÓ', JSON.stringify(st), errors);
    await browser.close();
})();
