// Prueba de humo de la app completa: carga sin internet, setlist, decks, HUD
const puppeteer = require('puppeteer-core');
const path = require('path');
const { BASE, CHROME } = require('./env');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    const browser = await puppeteer.launch({
        executablePath: CHROME,
        headless: 'new',
        args: ['--autoplay-policy=no-user-gesture-required', '--window-size=1600,1000'],
        defaultViewport: { width: 1600, height: 1000 },
        userDataDir: path.join(__dirname, 'profile-smoke'),
    });
    const ctx = browser.defaultBrowserContext();
    await ctx.overridePermissions(BASE, ['midi']);
    const page = await browser.newPage();
    const errors = [], external = [], notFound = [];
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('response', r => { if (r.status() >= 400) notFound.push(r.status() + ' ' + r.url()); });
    await page.setRequestInterception(true);
    page.on('request', r => {
        const u = r.url();
        if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:')) r.continue();
        else { external.push(u); r.abort(); }
    });
    await page.goto(BASE + '/', { waitUntil: 'load' });
    const ev = (fn, ...a) => page.evaluate(fn, ...a);
    // Esperar setlist y biblioteca
    for (let i = 0; i < 60; i++) {
        const ok = await ev(() => window.djApp && djApp.getSetlist().length > 0 && window.djLibrary && djLibrary.all().length > 0 && !!djApp.deckTrack('A'));
        if (ok) break;
        await sleep(250);
    }
    await sleep(1500);
    const info = await ev(async () => {
        await document.fonts.ready;
        const sl = djApp.getSetlist();
        const parties = sl.find(t => /parties/i.test(t.title));
        const st = djApp.state();
        const A = document.getElementById('local-player-a'), B = document.getElementById('local-player-b');
        return {
            setlist: sl.length,
            state: st,
            parties: parties && { entry: parties.entryBar, exit: parties.exitBar, improv: parties.improvBars, intro: parties.intro.slice(0, 60), effExit: djApp.exitBarOf(parties) },
            deckA: { title: (djApp.deckTrack('A') || {}).title, src: A.currentSrc.replace(location.origin, ''), stems: A.dataset.stems, gain: A.dataset.stemsGain, t: A.currentTime.toFixed(3), ready: A.readyState },
            deckB: { title: (djApp.deckTrack('B') || {}).title, src: B.currentSrc.replace(location.origin, ''), stems: B.dataset.stems, t: B.currentTime.toFixed(3), ready: B.readyState },
            fonts: {
                montserrat: document.fonts.check('700 12px Montserrat'),
                mono: document.fonts.check('400 12px "JetBrains Mono"'),
                fa: document.fonts.check('900 12px "Font Awesome 6 Free"'),
                loaded: Array.from(document.fonts).filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight)
            },
            status: document.getElementById('status-text').textContent,
            bhKey: document.getElementById('bh-key') && document.getElementById('bh-key').textContent,
            pilot: document.getElementById('pl-line1') && document.getElementById('pl-line1').textContent,
            midi: document.getElementById('midi-status').textContent.trim(),
            flow: document.getElementById('show-flow-time').textContent,
            setDur: document.getElementById('set-duration').textContent,
            items: document.querySelectorAll('.track-item').length,
            warn: document.querySelectorAll('.bars-badge.warn').length,
            improvBadges: document.querySelectorAll('.improv-badge').length,
            tabBadges: document.querySelectorAll('.tab-badge').length
        };
    });
    console.log(JSON.stringify(info, null, 1));
    await page.screenshot({ path: path.join(__dirname, 'smoke-1.png') });
    console.log('external requests:', external);
    console.log('http >= 400:', notFound);
    console.log('console errors/warnings:', errors);
    await browser.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
