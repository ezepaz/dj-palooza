/**
 * DJ Palooza - Live Bass & Progressive House Deck Engine
 */

// Initial User Selected Tracks Data with custom tabs, layers (Cimiento/Textura/Puente) & theatrical intros
const DEFAULT_SETLIST = [
    {
        id: "fluffysnaff-to-the-sun",
        title: "To The Sun (Deep House)",
        artist: "fluffysnaff",
        bpm: 120,
        layer: "Textura",
        energy: 2,
        key: "Am (8m)",
        entryBar: 1,
        exitBar: 64,
        youtubeId: "j2yS27Z-Zg8",
        duration: "4:30",
        durationSeconds: 270,
        intro: "Deep House flotante y relajante. Deja respirar los sintetizadores y acompaña con fundamentales largas.",
        tabs: [
            { time: 0, section: "INTRO FLOTANTE", text: "G|---------------------------------|\nD|---------------------------------|\nA|--0-0-0-0---0-0-0-0--------------|\nE|---------------------3-3-3-3-----|" }
        ]
    },
    {
        id: "gotye-somebody",
        title: "Somebody (con Kimbra y Sante Sansone)",
        artist: "Gotye / FISHER / Chris Lake",
        bpm: 126,
        layer: "Cimiento",
        energy: 4,
        key: "Dm (7m)",
        entryBar: 16,
        exitBar: 80,
        youtubeId: "s5R-tQ3sH0o",
        duration: "2:34",
        durationSeconds: 154,
        intro: "Tech House enérgico con la icónica vocal de Gotye. El bajo físico sostiene un groove rítmico pesado en contratiempo.",
        tabs: [
            { time: 0, section: "GROOVE TECH HOUSE", text: "G|--------7~~-------5~~------------|\nD|---------------------------------|\nA|--5-5-5-----5-5-5-----5-5-5-3-3-3|\nE|---------------------------------|" }
        ]
    },
    {
        id: "farruko-pepas-remix",
        title: "Pepas (Tiësto Remix)",
        artist: "Farruko y Tiësto",
        bpm: 128,
        layer: "Puente",
        energy: 5,
        key: "Fm (9m)",
        entryBar: 32,
        exitBar: 128,
        youtubeId: "a8s9z689G7g",
        duration: "3:44",
        durationSeconds: 224,
        intro: "¡Clímax absoluto de EDM! Toca octavas rítmicas explosivas siguiendo el pulso del sintetizador principal.",
        tabs: [
            { time: 0, section: "EDM EXPLOSION DROP", text: "G|---------------------------------|\nD|--3-3-3-3-3-3-3-3----------------|\nA|------------------3-3-3-3-3-3-3-3|\nE|---------------------------------|" }
        ]
    },
    {
        id: "progressive-house-beat",
        title: "Progressive House Beat",
        artist: "Generic Artist",
        bpm: 124,
        layer: "Cimiento",
        energy: 3,
        key: "Gm (6m)",
        entryBar: 32,
        exitBar: 128,
        youtubeId: "s9MszVE7aR4",
        duration: "5:30",
        durationSeconds: 330,
        intro: "Base sólida para montar sintes de Rock. Deja que la máquina marque el cimiento mientras tú improvisas líneas de bajo agresivas al estilo Roger Waters.",
        tabs: [
            { time: 0, section: "INTRO - SOLO BOMBO", text: "G|---------------------------------|\nD|---------------------------------|\nA|---------------------------------|\nE|--3-3-3-3---3-3-3-3---3-3-3-3----|" },
            { time: 30, section: "GROOVE SOLID BASS", text: "G|---------------------------------|\nD|---------------------------------|\nA|--------5~~-------3~~------------|\nE|--3-3-3-----3-3-3-----3-3-3-1-1-1|" }
        ]
    },
    {
        id: "rock-solo-bridge",
        title: "Rock Solo Bridge (Puente)",
        artist: "Generic Artist",
        bpm: 124,
        layer: "Puente",
        energy: 4,
        key: "Gm (6m)",
        entryBar: 16,
        exitBar: 48,
        youtubeId: "YtdWHFwmd2o",
        duration: "3:40",
        durationSeconds: 220,
        intro: "Momento clímax de transición dramática. El puente eleva el set hacia el desenlace. Toca con fuerza y distorsión.",
        tabs: [
            { time: 0, section: "PULSO INICIAL PUENTE", text: "G|---------------------------------|\nD|---------------------------------|\nA|--5-5-5-5-5-5-5-5-3-3-3-3-3-3-3-3|\nE|---------------------------------|" }
        ]
    }
];

// App State
let setlist = [...DEFAULT_SETLIST];
let activeTrackIndex = 0;
let isPlaying = false;
let isBassModeActive = false;
let isAutoMixEnabled = true;
let isScrollSyncEnabled = true;
let isLoop32Active = false;
let accumulatedLoopSeconds = parseFloat(localStorage.getItem("dj_palooza_accumulated_loop_seconds")) || 0;
let accumulatedLoopSecondsBeforeClimax = parseFloat(localStorage.getItem("dj_palooza_loop_before_climax")) || 0;
let lastLoopTime = 0;
let tabFontSize = 0.85; // rem (reducido inicialmente para evitar envoltura de cuerdas)

// Double Deck Configuration for YouTube API
let playerA = null;
let playerB = null;
let activeDeck = 'A'; // 'A' or 'B'
let crossfaderValue = 50; // range: 0 (all A) to 100 (all B)
let ytApiReady = false;
let trackingInterval = null;

// Global variables to track active playback progress, consumed by canvas visualizer
let currentTime = 0;
let duration = 0;

// Local Audio Configuration (Offline practicing hybrid support)
let localPlayerA = null;
let localPlayerB = null;
let deckModeA = 'youtube'; // 'youtube' or 'local'
let deckModeB = 'youtube'; // 'youtube' or 'local'

// Playback source caching to prevent auto-mix reset
let loadedSrcA = null;
let loadedSrcB = null;
let loadedYidA = null;
let loadedYidB = null;

// Visualizer State
let canvasActive = null;
let ctxActive = null;
let canvasNext = null;
let ctxNext = null;
let animationFrameId = null;
let lastBeatTimeActive = 0;
let lastBeatTimeNext = 0;
let mockAudioFreqsActive = new Array(64).fill(0);
let mockAudioFreqsNext = new Array(64).fill(0);
const realSpectrumBuf = new Float32Array(64);

// Initialize App
document.addEventListener("DOMContentLoaded", () => {
    initPasscode();
    initUI();
    initCanvas();
    importFromSheets(false); // Silent autoload of strategic sheet on startup!
    initMIDI();             // Connect Pioneer DDJ-WeGO USB MIDI Controller!
});

// Passcode Validation Logic
function initPasscode() {
    const passcodeScreen = document.getElementById("password-screen");
    const passcodeInput = document.getElementById("app-passcode");
    const btnEnter = document.getElementById("btn-enter");
    const errorMsg = document.getElementById("password-error");

    // Auto-login session remember check
    if (localStorage.getItem("dj_palooza_auth") === "true") {
        passcodeScreen.style.display = "none";
        // Unlock audio context on first click anywhere in the document
        document.addEventListener("click", unlockAudioContext, { once: true });
        return;
    }

    function verify() {
        const enteredVal = passcodeInput.value.trim().toLowerCase();
        if (enteredVal === "ezepalooza") {
            localStorage.setItem("dj_palooza_auth", "true");
            passcodeScreen.style.opacity = "0";
            setTimeout(() => {
                passcodeScreen.style.display = "none";
            }, 500);
            unlockAudioContext();
        } else {
            errorMsg.style.display = "block";
            passcodeInput.value = "";
            passcodeInput.focus();
        }
    }

    btnEnter.addEventListener("click", verify);
    passcodeInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") verify();
    });
}

// Motor de audio propio (audio-engine.js): se crea con el primer gesto del usuario
function ensureAudioEngine() {
    const engine = window.djEngine;
    if (!engine) return null;
    if (!engine.ready) {
        try {
            engine.init({ A: localPlayerA, B: localPlayerB });
            updateDeckVolumes();
        } catch (err) {
            console.error("No se pudo iniciar el motor de audio:", err);
            return null;
        }
    }
    engine.resume();
    return engine;
}

// Tema cargado en cada deck (lo usa el mixer)
window.getDeckTrack = function (deckId) {
    if (deckLoaded[deckId]) return deckLoaded[deckId];
    if (!setlist.length) return null;
    const nextIndex = (activeTrackIndex + 1) % setlist.length;
    return deckId === activeDeck ? setlist[activeTrackIndex] : setlist[nextIndex];
};

// Silent Web Audio / HTML5 Audio unlocking for tablet autoplay policies
function unlockAudioContext(e) {
    ensureAudioEngine();
    if (e && e.target && (e.target.id === "btn-play-pause" || e.target.closest("#btn-play-pause"))) {
        return;
    }
    if (localPlayerA) {
        localPlayerA.play().then(() => { localPlayerA.pause(); }).catch(e => console.log("Unlock A info:", e));
    }
    if (localPlayerB) {
        localPlayerB.play().then(() => { localPlayerB.pause(); }).catch(e => console.log("Unlock B info:", e));
    }
}

// Setup UI Element Listeners
function initUI() {
    canvasActive = document.getElementById("active-visualizer");
    ctxActive = canvasActive.getContext("2d");

    canvasNext = document.getElementById("next-visualizer");
    ctxNext = canvasNext.getContext("2d");

    // Initialize local players
    localPlayerA = document.getElementById("local-player-a");
    localPlayerB = document.getElementById("local-player-b");
    
    // Wire local player events to trigger transition when a local track ends
    if (localPlayerA) {
        localPlayerA.addEventListener("ended", () => {
            if (activeDeck === 'A') handleTrackEnd();
        });
    }
    if (localPlayerB) {
        localPlayerB.addEventListener("ended", () => {
            if (activeDeck === 'B') handleTrackEnd();
        });
    }

    // Transport buttons
    document.getElementById("btn-play-pause").addEventListener("click", togglePlayPause);
    document.getElementById("btn-prev").addEventListener("click", playPreviousTrack);
    document.getElementById("btn-next").addEventListener("click", triggerNextOrCrossfade);
    
    // Toggle buttons
    const btnAutomix = document.getElementById("btn-automix-toggle");
    btnAutomix.addEventListener("click", () => {
        isAutoMixEnabled = !isAutoMixEnabled;
        btnAutomix.classList.toggle("active", isAutoMixEnabled);
        document.getElementById("automix-badge").style.display = isAutoMixEnabled ? "block" : "none";
    });

    const btnLoop32 = document.getElementById("btn-loop32");
    btnLoop32.addEventListener("click", () => {
        isLoop32Active = !isLoop32Active;
        btnLoop32.classList.toggle("active", isLoop32Active);
        document.getElementById("status-text").textContent = isLoop32Active ? "BUCLE DE 32 COMPASES ACTIVADO" : "BUCLE DESACTIVADO";
    });

    const btnBassMode = document.getElementById("btn-bass-mode");
    btnBassMode.addEventListener("click", () => {
        isBassModeActive = !isBassModeActive;
        btnBassMode.classList.toggle("active", isBassModeActive);
        
        // Simular ecualización disminuyendo volumen general de YouTube para que brille el bajo real
        updateDeckVolumes();
    });

    const btnScrollSync = document.getElementById("btn-scroll-sync");
    btnScrollSync.addEventListener("click", () => {
        isScrollSyncEnabled = !isScrollSyncEnabled;
        btnScrollSync.classList.toggle("btn-active", isScrollSyncEnabled);
    });

    // Tab Font Scaling (Ajuste más fino y con límites extendidos)
    document.getElementById("btn-font-plus").addEventListener("click", () => {
        if (tabFontSize < 1.8) {
            tabFontSize += 0.05;
            document.getElementById("tab-content").style.fontSize = `${tabFontSize}rem`;
        }
    });
    document.getElementById("btn-font-minus").addEventListener("click", () => {
        if (tabFontSize > 0.5) {
            tabFontSize -= 0.05;
            document.getElementById("tab-content").style.fontSize = `${tabFontSize}rem`;
        }
    });

    // Crossfader Input
    const crossfader = document.getElementById("crossfader");
    crossfader.addEventListener("input", (e) => {
        crossfaderValue = parseInt(e.target.value);
        updateDeckVolumes();
    });

    // Show Flow energy controller button events
    const btnFlowDelay = document.getElementById("btn-flow-delay");
    if (btnFlowDelay) {
        btnFlowDelay.addEventListener("click", () => reorganizeShowBlocks('delay'));
    }
    const btnFlowAdvance = document.getElementById("btn-flow-advance");
    if (btnFlowAdvance) {
        btnFlowAdvance.addEventListener("click", () => reorganizeShowBlocks('advance'));
    }

    // Import from Google Sheets
    document.getElementById("btn-import").addEventListener("click", importFromSheets);

    // Search bar event listener
    const searchInput = document.getElementById("search-tracks-input");
    if (searchInput) {
        searchInput.addEventListener("input", (e) => {
            renderSetlist(e.target.value);
        });
    }

    // Automix Editing Listeners
    const btnApplyTrack = document.getElementById("btn-apply-track");
    if (btnApplyTrack) {
        btnApplyTrack.addEventListener("click", () => {
            if (activeTrackIndex >= 0 && activeTrackIndex < setlist.length) {
                setlist[activeTrackIndex].entryBar = document.getElementById("edit-entry").value;
                setlist[activeTrackIndex].exitBar = document.getElementById("edit-exit").value;
                renderSetlist(searchInput ? searchInput.value : "");
                alert("Marcas de compás actualizadas en la memoria.\nRecuerda usar 'GUARDAR CSV' para guardar los cambios en disco.");
            }
        });
    }

    const btnSaveSetlist = document.getElementById("btn-save-setlist");
    if (btnSaveSetlist) {
        btnSaveSetlist.addEventListener("click", () => {
            fetch("/save_setlist", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(setlist)
            })
            .then(res => res.json())
            .then(data => {
                if (data.status === "success") alert("¡Setlist guardado exitosamente en setlist.csv!");
                else alert("Error al guardar.");
            }).catch(err => alert("Error de conexión. Asegúrate de estar usando server.py"));
        });
    }

    const btnExportMix = document.getElementById("btn-export-mix");
    if (btnExportMix) {
        btnExportMix.addEventListener("click", () => {
            if (confirm("¿Comenzar a procesar el Mix Continuo (Automix)?\nEsto unirá las pistas en un solo archivo MP3 según las marcas de entrada y salida.")) {
                fetch("/export_mix", { method: "POST" })
                .then(res => res.json())
                .then(data => {
                    if (data.status === "started") alert("Proceso en segundo plano iniciado.\nSe creará el archivo 'DJ_Palooza_Mix_Completo.mp3' en tu escritorio cuando termine.");
                }).catch(err => alert("Error al iniciar automix."));
            }
        });
    }

    const btnAnalyzeTrack = document.getElementById("btn-analyze-track");
    if (btnAnalyzeTrack) {
        btnAnalyzeTrack.addEventListener("click", () => {
            if (activeTrackIndex >= 0 && activeTrackIndex < setlist.length) {
                const track = setlist[activeTrackIndex];
                btnAnalyzeTrack.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> ANALIZANDO...';
                btnAnalyzeTrack.disabled = true;
                
                fetch("/analyze_track", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ youtubeId: track.youtubeId, libraryId: track.libraryId })
                })
                .then(res => res.json())
                .then(data => {
                    btnAnalyzeTrack.innerHTML = '<i class="fa-solid fa-brain"></i> ANALIZAR PISTA (IA)';
                    btnAnalyzeTrack.disabled = false;
                    
                    if (data.error) {
                        alert("Error de análisis: " + data.error);
                        return;
                    }
                    
                    // Update track in memory (BPM exacto del beatgrid)
                    track.bpm = data.bpmExact ? Math.round(data.bpmExact * 100) / 100 : data.bpm;
                    track.key = data.key;
                    if (data.libraryId) track.libraryId = data.libraryId;
                    if (window.djLibrary) window.djLibrary.reload();
                    if (window.djDecks && data.libraryId) window.djDecks.invalidate(data.libraryId);
                    
                    alert(`Análisis exitoso:\nBPM: ${data.bpm}\nClave: ${data.key}\n\nRecuerda GUARDAR CSV.`);
                    renderSetlist(searchInput ? searchInput.value : "");
                    // Also update HUD immediately
                    document.getElementById("hud-bpm").innerHTML = `${track.bpm} <small>BPM</small>`;
                })
                .catch(err => {
                    btnAnalyzeTrack.innerHTML = '<i class="fa-solid fa-brain"></i> ANALIZAR PISTA (IA)';
                    btnAnalyzeTrack.disabled = false;
                    alert("Error de conexión al analizar la pista.");
                });
            }
        });
    }

    // VJ Fullscreen mode toggle
    const btnVj = document.getElementById("btn-vj-mode");
    if (btnVj) btnVj.addEventListener("click", toggleVjMode);

    const btnCloseVj = document.getElementById("btn-close-vj");
    if (btnCloseVj) btnCloseVj.addEventListener("click", toggleVjMode);

    // Exit VJ mode clicking on canvas
    document.getElementById("active-visualizer").addEventListener("click", () => {
        if (document.body.classList.contains("vj-mode-active")) toggleVjMode();
    });
    document.getElementById("next-visualizer").addEventListener("click", () => {
        if (document.body.classList.contains("vj-mode-active")) toggleVjMode();
    });

    // Escape key exits VJ Mode
    window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && document.body.classList.contains("vj-mode-active")) {
            toggleVjMode();
        }
    });

    // Initial update of show status and elapsed timeline
    setTimeout(updateShowFlowStatus, 500);
}

function toggleVjMode() {
    document.body.classList.toggle("vj-mode-active");
    window.vjStars = null;
    setTimeout(resizeCanvas, 150);
}

// Elimina una pista del setlist en memoria y actualiza automáticamente el archivo setlist.csv
function deleteTrackFromSetlist(index) {
    if (index < 0 || index >= setlist.length) return;
    const track = setlist[index];
    if (confirm(`¿Estás seguro de eliminar el tema '${track.title}' del setlist?\nSe actualizará automáticamente el archivo setlist.csv en disco.`)) {
        setlist.splice(index, 1);
        
        if (activeTrackIndex === index) {
            activeTrackIndex = Math.min(index, Math.max(0, setlist.length - 1));
            if (setlist.length > 0) loadTrack(activeTrackIndex);
        } else if (activeTrackIndex > index) {
            activeTrackIndex--;
        }
        
        const searchInput = document.getElementById("search-tracks-input");
        renderSetlist(searchInput ? searchInput.value : "");
        
        // Guardar en disco al instante via server.py
        fetch("/save_setlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(setlist)
        })
        .then(res => res.json())
        .then(data => {
            if (data.status === "success") {
                const statusText = document.getElementById("status-text");
                if (statusText) statusText.textContent = `🗑️ ELIMINADO Y GUARDADO (${setlist.length} TEMAS)`;
            } else {
                alert("Tema eliminado en pantalla, pero hubo un error al guardar en setlist.csv.");
            }
        }).catch(err => {
            alert("Tema eliminado de la lista en pantalla. Para guardar en disco permanentemente, asegúrate de tener server.py en ejecución.");
        });
    }
}

// Render dynamic track list
function renderSetlist(filterText = "") {
    const listContainer = document.getElementById("setlist-tracks");
    listContainer.innerHTML = "";
    calculateSetDuration();

    const normalizedFilter = filterText.toLowerCase().trim();
    let visibleCount = 0;

    setlist.forEach((track, index) => {
        const title = (track.title || "").toLowerCase();
        const artist = (track.artist || "").toLowerCase();
        const layer = (track.layer || "").toLowerCase();

        if (normalizedFilter && 
            !title.includes(normalizedFilter) && 
            !artist.includes(normalizedFilter) && 
            !layer.includes(normalizedFilter)) {
            return; // Skip rendering this item
        }

        visibleCount++;

        const item = document.createElement("div");
        item.className = `track-item ${index === activeTrackIndex ? 'active' : ''}`;
        item.dataset.index = index;
        item.addEventListener("click", () => {
            if (activeTrackIndex !== index) {
                loadTrack(index);
            }
        });

        const layerClass = `layer-${(track.layer || 'textura').toLowerCase()}`;
        const energyIcons = "⚡".repeat(track.energy || 3);
        const barsCue = (track.entryBar && track.exitBar) ? `Compás: ${track.entryBar}-${track.exitBar}` : 'Compás: 1-64';

        item.innerHTML = `
            <div class="track-num">${String(index + 1).padStart(2, '0')}</div>
            <div class="track-info">
                <div class="track-title">${track.title}</div>
                <div class="track-artist">${track.artist}</div>
                <div class="track-detail-row">
                    <span class="track-layer-badge ${layerClass}">${track.layer || 'Textura'}</span>
                    <span class="energy-indicator" title="Energía">${energyIcons}</span>
                    <span class="key-badge" title="Clave Armónica">${track.key || 'Gm'}</span>
                    <span class="bars-badge">${barsCue}</span>
                </div>
            </div>
            <div class="track-meta">
                <div class="track-duration">${track.duration || '3:30'}</div>
                <div class="track-bpm">${track.bpm || 120} BPM</div>
            </div>
            <button class="btn-delete-track" title="Eliminar tema del setlist y del archivo CSV">
                <i class="fa-solid fa-trash-can"></i>
            </button>
        `;

        const deleteBtn = item.querySelector(".btn-delete-track");
        if (deleteBtn) {
            deleteBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                deleteTrackFromSetlist(index);
            });
        }

        listContainer.appendChild(item);
    });

    if (normalizedFilter) {
        document.getElementById("track-count").textContent = `${visibleCount}/${setlist.length} Temas`;
    } else {
        document.getElementById("track-count").textContent = `${setlist.length} Temas`;
    }
}

// Calculate total duration based on entry/exit bars and BPM
function calculateSetDuration() {
    let totalSeconds = 0;
    setlist.forEach(track => {
        const bpm = track.bpm || 120;
        const entry = track.entryBar || 1;
        const exit = track.exitBar || 64;
        const activeBars = Math.max(0, exit - entry);
        
        // At 4/4 signature, 1 bar at N BPM = 4 beats = 4 * (60 / BPM) = 240 / BPM seconds
        const secondsPerBar = 240 / bpm;
        totalSeconds += activeBars * secondsPerBar;
    });

    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = Math.floor(totalSeconds % 60);

    const formatted = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    document.getElementById("set-duration").textContent = `Duración Real: ${formatted}`;
}

// YouTube Player API Callback
window.onYouTubeIframeAPIReady = function() {
    ytApiReady = true;
    
    // Create Deck A Player
    playerA = new YT.Player('deck-a-player', {
        height: '100%',
        width: '100%',
        videoId: setlist[0].youtubeId,
        playerVars: {
            'autoplay': 0,
            'controls': 0,
            'disablekb': 1,
            'rel': 0,
            'showinfo': 0,
            'mute': 0
        },
        events: {
            'onReady': onPlayerReady,
            'onStateChange': (e) => onPlayerStateChange(e, 'A')
        }
    });

    // Create Deck B Player
    playerB = new YT.Player('deck-b-player', {
        height: '100%',
        width: '100%',
        videoId: setlist[1] ? setlist[1].youtubeId : setlist[0].youtubeId,
        playerVars: {
            'autoplay': 0,
            'controls': 0,
            'disablekb': 1,
            'rel': 0,
            'showinfo': 0,
            'mute': 0
        },
        events: {
            'onReady': onPlayerReady,
            'onStateChange': (e) => onPlayerStateChange(e, 'B')
        }
    });
};

function onPlayerReady(event) {
    updateDeckVolumes();
}

function onPlayerStateChange(event, deck) {
    if (event.data === YT.PlayerState.PLAYING) {
        if (deck === activeDeck) {
            isPlaying = true;
            const playBtn = document.getElementById("btn-play-pause");
            playBtn.innerHTML = '<i class="fa-solid fa-pause"></i> PAUSE';
            playBtn.classList.add("playing");
            document.getElementById("status-text").textContent = `REPRODUCIENDO DECK ${deck}`;
            startProgressTracking();
        }
    } else if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.ENDED) {
        if (deck === activeDeck && event.data === YT.PlayerState.ENDED) {
            handleTrackEnd();
        }
    }
}

// Helper seguro para posicionar audio HTML5 en el segundo exacto sin que el navegador lo reinicie a 0 durante la carga
function seekLocalPlayerSafely(player, targetSeconds) {
    if (!player) return;
    if (Math.abs(player.currentTime - targetSeconds) < 2 && player.currentTime >= targetSeconds) return;
    
    if (player.readyState >= 1) {
        player.currentTime = targetSeconds;
    } else {
        const onLoaded = () => {
            player.currentTime = targetSeconds;
            player.removeEventListener('loadedmetadata', onLoaded);
        };
        player.addEventListener('loadedmetadata', onLoaded);
    }
}

// Resuelve el audio local de un tema: biblioteca (media/<id>) o carpeta audio/ original
async function detectLocalAudio(trackOrId) {
    const track = (trackOrId && typeof trackOrId === 'object') ? trackOrId : { youtubeId: trackOrId };
    const libId = window.djDecks ? window.djDecks.libIdFor(track) : (track.libraryId || null);
    if (libId) return `media/${encodeURIComponent(libId)}`;
    const youtubeId = track.youtubeId;
    if (!youtubeId) return null;
    const extensions = ['m4a', 'webm', 'mp3', 'ogg'];
    for (const ext of extensions) {
        try {
            const url = `audio/${youtubeId}.${ext}`;
            const res = await fetch(url, { method: 'HEAD' });
            if (res.ok) {
                return url; // Found local file!
            }
        } catch (e) {
            // Ignore error
        }
    }
    return null; // Sin archivo local: el deck solo muestra el video, sin audio
}

// Tema cargado en cada deck
const deckLoaded = { A: null, B: null };
let transitionTimer = null;

function playerFor(deckId) { return deckId === 'A' ? localPlayerA : localPlayerB; }
function ytPlayerFor(deckId) { return deckId === 'A' ? playerA : playerB; }
function deckModeOf(deckId) { return deckId === 'A' ? deckModeA : deckModeB; }
function setDeckModeOf(deckId, mode) { if (deckId === 'A') deckModeA = mode; else deckModeB = mode; }
function loadedSrcOf(deckId) { return deckId === 'A' ? loadedSrcA : loadedSrcB; }
function setLoadedSrcOf(deckId, v) { if (deckId === 'A') loadedSrcA = v; else loadedSrcB = v; }
function loadedYidOf(deckId) { return deckId === 'A' ? loadedYidA : loadedYidB; }
function setLoadedYidOf(deckId, v) { if (deckId === 'A') loadedYidA = v; else loadedYidB = v; }
const idleDeckId = () => (activeDeck === 'A' ? 'B' : 'A');

// Segundo exacto de un compás según el beatgrid analizado (o el BPM del setlist)
function trackBarSeconds(track, bar, deckId) {
    if (!track) return 0;
    if (window.djDecks) return window.djDecks.barTimeFor(track, bar, deckId);
    return Math.max(0, ((bar || 1) - 1) * (240 / (parseFloat(track.bpm) || 120)));
}

function cancelScheduledTransition() {
    if (transitionTimer) { clearTimeout(transitionTimer); transitionTimer = null; }
}

// Carga un tema en un deck (archivo local; si no hay, solo el video de YouTube sin audio)
async function prepareDeck(deckId, track, seekSeconds, { play = false, forceSeek = false } = {}) {
    const player = playerFor(deckId);
    const yt = ytPlayerFor(deckId);
    const frame = document.getElementById(deckId === 'A' ? 'deck-a-player' : 'deck-b-player');
    deckLoaded[deckId] = track;
    const url = await detectLocalAudio(track);
    if (deckLoaded[deckId] !== track) return url; // se cargó otro tema mientras tanto

    if (url) {
        setDeckModeOf(deckId, 'local');
        if (player) {
            if (loadedSrcOf(deckId) !== url) {
                player.src = url;
                player.load();
                setLoadedSrcOf(deckId, url);
                setLoadedYidOf(deckId, null);
                seekLocalPlayerSafely(player, seekSeconds);
            } else if (forceSeek) {
                if (player.readyState >= 1) player.currentTime = seekSeconds;
                else seekLocalPlayerSafely(player, seekSeconds);
            }
            if (play) player.play().catch(err => console.warn('No se pudo reproducir:', err));
        }
        if (frame) frame.style.opacity = "0";
    } else {
        setDeckModeOf(deckId, 'youtube');
        if (player && loadedSrcOf(deckId)) {
            player.pause();
            player.removeAttribute('src');
            player.load();
            setLoadedSrcOf(deckId, null);
        }
        if (yt && ytApiReady && track.youtubeId) {
            if (loadedYidOf(deckId) !== track.youtubeId) {
                yt.cueVideoById(track.youtubeId, seekSeconds);
                setLoadedYidOf(deckId, track.youtubeId);
            } else if (forceSeek) {
                yt.seekTo(seekSeconds, true);
            }
            if (play) yt.playVideo();
        }
        if (frame) frame.style.opacity = "0.15";
    }
    return url;
}

function sourceBadge(url) {
    return url ? '<span class="source-badge badge-local">LOCAL</span>'
        : '<span class="source-badge badge-yt" title="No hay archivo local: solo se muestra el video, sin audio">SIN AUDIO</span>';
}

function updateDeckLabels(track, nextTrack, urlActive, urlNext) {
    const idle = idleDeckId();
    document.getElementById(activeDeck === 'A' ? "deck-a-title" : "deck-b-title").textContent = track.title;
    document.getElementById(idle === 'A' ? "deck-a-title" : "deck-b-title").textContent = nextTrack.title;
    document.getElementById("vis-active-label").innerHTML = `<i class="fa-solid fa-compact-disc fa-spin"></i> EN VIVO (DECK ${activeDeck}) ${urlActive === undefined ? '' : sourceBadge(urlActive)}`;
    document.getElementById("vis-next-label").innerHTML = `<i class="fa-solid fa-forward-step"></i> PREPARADO (DECK ${idle}) ${urlNext === undefined ? '' : sourceBadge(urlNext)}`;
    document.getElementById("vis-next-track-name").textContent = `Siguiente: ${nextTrack.title} (${nextTrack.bpm} BPM)`;
}

// Load Track to Player Deck
async function loadTrack(index) {
    if (index < 0 || index >= setlist.length) return;
    if (!isTransitioning) cancelScheduledTransition();

    // Highlight track in list
    const oldActive = document.querySelector(".track-item.active");
    if (oldActive) oldActive.classList.remove("active");
    const newActive = document.querySelector(`.track-item[data-index="${index}"]`);
    if (newActive) {
        newActive.classList.add("active");
        newActive.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    activeTrackIndex = index;
    localStorage.setItem("dj_palooza_active_track", index);
    if (index === 0) {
        accumulatedLoopSeconds = 0;
        accumulatedLoopSecondsBeforeClimax = 0;
        localStorage.setItem("dj_palooza_accumulated_loop_seconds", 0);
        localStorage.setItem("dj_palooza_loop_before_climax", 0);
    }
    const track = setlist[activeTrackIndex];

    // Load theatrical notes
    document.getElementById("theatrical-content").textContent = track.intro;

    // Load tabs structure
    renderTabs(track);

    // Load BPM & HUD Info
    document.getElementById("hud-bpm").innerHTML = `${track.bpm} <small>BPM</small>`;

    // Populate Edit Fields
    const editEntry = document.getElementById("edit-entry");
    const editExit = document.getElementById("edit-exit");
    if (editEntry) editEntry.value = track.entryBar || "";
    if (editExit) editExit.value = track.exitBar || "";

    const nextIndex = (index + 1) % setlist.length;
    const nextTrack = setlist[nextIndex];
    const idle = idleDeckId();

    // Update deck titles instantly to prevent UI mismatch lag
    updateDeckLabels(track, nextTrack);

    // Deck activo: el tema actual (se posiciona en su compás de entrada si no está sonando)
    const entryActive = trackBarSeconds(track, parseInt(track.entryBar) || 1, activeDeck);
    const urlActive = await prepareDeck(activeDeck, track, entryActive, { play: isPlaying, forceSeek: !isPlaying });

    // Deck en espera: el próximo tema (solo si no está sonando)
    let urlNext = loadedSrcOf(idle);
    const idlePlayer = playerFor(idle);
    if (!(idlePlayer && !idlePlayer.paused && idlePlayer.src)) {
        const entryNext = trackBarSeconds(nextTrack, parseInt(nextTrack.entryBar) || 1, idle);
        urlNext = await prepareDeck(idle, nextTrack, entryNext, { forceSeek: true });
    }
    updateDeckLabels(track, nextTrack, urlActive, urlNext);

    // Actualizar Tonalidad Mayor Relativa para improvisación en el bajo
    const relativeMajor = getRelativeMajor(track.key);
    const tonalityValEl = document.getElementById("giant-tonality-val");
    if (tonalityValEl) {
        tonalityValEl.textContent = relativeMajor;
    }

    updateDeckVolumes();
    updateShowFlowStatus();
}

// Recarga el deck en espera con el próximo tema del setlist (si no está sonando)
async function refreshIdleDeck() {
    if (!setlist.length || isTransitioning) return;
    const idle = idleDeckId();
    const p = playerFor(idle);
    if (p && !p.paused && p.src) return;
    const track = setlist[activeTrackIndex];
    const next = setlist[(activeTrackIndex + 1) % setlist.length];
    const url = await prepareDeck(idle, next, trackBarSeconds(next, parseInt(next.entryBar) || 1, idle), { forceSeek: true });
    updateDeckLabels(track, next, loadedSrcOf(activeDeck), url);
}

// Manage Audio Volumes and Auto-mix Crossfader
function updateDeckVolumes() {
    // YouTube queda solo como video de fondo: el audio sale siempre de los archivos locales
    if (ytApiReady) {
        if (playerA && playerA.setVolume) playerA.setVolume(0);
        if (playerB && playerB.setVolume) playerB.setVolume(0);
    }

    const engine = window.djEngine;
    let gainA, gainB;
    if (engine && engine.ready) {
        engine.setCrossfader(crossfaderValue / 100);
        // Modo bajo: atenúa la música para que se luzca el bajo en vivo
        engine.setDuck(isBassModeActive ? 0.4 : 1);
        [gainA, gainB] = engine.crossfaderGains();
        gainA *= engine.deck('A') ? engine.deck('A').state.fader : 1;
        gainB *= engine.deck('B') ? engine.deck('B').state.fader : 1;
    } else {
        // Antes del primer gesto del usuario el motor no existe todavía
        const baseVolume = isBassModeActive ? 0.4 : 1;
        gainA = 1 - (crossfaderValue / 100);
        gainB = crossfaderValue / 100;
        if (localPlayerA) localPlayerA.volume = gainA * baseVolume;
        if (localPlayerB) localPlayerB.volume = gainB * baseVolume;
    }

    // Update HUD visualizer volumes
    document.getElementById("deck-a-vol-fill").style.width = `${Math.min(1, gainA) * 100}%`;
    document.getElementById("deck-b-vol-fill").style.width = `${Math.min(1, gainB) * 100}%`;
}

// Start Tracking current time for scrolling tabs
function startProgressTracking() {
    if (trackingInterval) clearInterval(trackingInterval);
    
    trackingInterval = setInterval(() => {
        if (!isPlaying) return;
        
        currentTime = 0;
        duration = 0;

        if (activeDeck === 'A') {
            if (deckModeA === 'local' && localPlayerA) {
                currentTime = localPlayerA.currentTime;
                duration = localPlayerA.duration || 0;
            } else if (playerA && playerA.getCurrentTime && ytApiReady) {
                currentTime = playerA.getCurrentTime();
                duration = playerA.getDuration();
            }
        } else {
            if (deckModeB === 'local' && localPlayerB) {
                currentTime = localPlayerB.currentTime;
                duration = localPlayerB.duration || 0;
            } else if (playerB && playerB.getCurrentTime && ytApiReady) {
                currentTime = playerB.getCurrentTime();
                duration = playerB.getDuration();
            }
        }

        if (duration > 0) {
            // Update Time Indicators
            document.getElementById("current-time").textContent = formatTime(currentTime);
            document.getElementById("total-time").textContent = formatTime(duration);

            // Sync scroll tabs
            syncTabsScroll(currentTime);

            // Update Show Flow status and elapsed timeline in real-time
            updateShowFlowStatus();

            // Sincronizar fraseo de 32 compases (Estándar de Oro) sobre el beatgrid analizado
            const curTrack = setlist[activeTrackIndex];
            const bpm = curTrack ? (parseFloat(curTrack.bpm) || 120) : 120;
            const grid = window.djDecks ? window.djDecks.gridFor(curTrack, window.djDecks.D[activeDeck]) : { bar: 240 / bpm, offset: 0 };
            const secondsPerBar = grid.bar;
            const currentBar = Math.max(1, Math.floor((currentTime - grid.offset) / secondsPerBar) + 1);
            const phrasingBar = ((currentBar - 1) % 32) + 1;
            
            // Actualizar HUD de fraseo
            const absBarNumEl = document.getElementById("abs-bar-num");
            const phrasingNumEl = document.getElementById("phrasing-num");
            const phrasingFillEl = document.getElementById("phrasing-fill");
            if (absBarNumEl) absBarNumEl.textContent = String(Math.floor(currentBar)).padStart(2, '0');
            if (phrasingNumEl) phrasingNumEl.textContent = String(phrasingBar).padStart(2, '0');
            if (phrasingFillEl) phrasingFillEl.style.width = `${(phrasingBar / 32) * 100}%`;

            // Loop 32 Bars logic (loops the current active 32-bar phrasing block)
            if (isLoop32Active) {
                const loopDuration = 32 * secondsPerBar;
                const currentBlockIndex = Math.max(0, Math.floor((currentTime - grid.offset) / loopDuration));
                const blockStart = grid.offset + currentBlockIndex * loopDuration;
                const blockEnd = blockStart + loopDuration;

                // Loop back to blockStart if we reach the end of the current 32-bar phrasing block or the song ends
                if (currentTime >= blockEnd - 0.8 || (duration > 0 && currentTime >= duration - 0.8)) {
                    if (Date.now() - lastLoopTime > 2000) {
                        lastLoopTime = Date.now();
                        accumulatedLoopSeconds += loopDuration;
                        localStorage.setItem("dj_palooza_accumulated_loop_seconds", accumulatedLoopSeconds);
                        
                        const animalsIndex = setlist.findIndex(t => t.title.toLowerCase().includes("animals") || t.id.toLowerCase().includes("animals"));
                        if (activeTrackIndex < animalsIndex) {
                            accumulatedLoopSecondsBeforeClimax += loopDuration;
                            localStorage.setItem("dj_palooza_loop_before_climax", accumulatedLoopSecondsBeforeClimax);
                        }
                        
                        updateShowFlowStatus();
                    }

                    const targetTime = Math.max(0, blockStart);
                    if (activeDeck === 'A') {
                        if (deckModeA === 'local' && localPlayerA) {
                            localPlayerA.currentTime = targetTime;
                        } else if (playerA && playerA.seekTo && ytApiReady) {
                            playerA.seekTo(targetTime, true);
                        }
                    } else {
                        if (deckModeB === 'local' && localPlayerB) {
                            localPlayerB.currentTime = targetTime;
                        } else if (playerB && playerB.seekTo && ytApiReady) {
                            playerB.seekTo(targetTime, true);
                        }
                    }
                    document.getElementById("status-text").textContent = `BUCLE COMPASES ${currentBlockIndex * 32} - ${(currentBlockIndex + 1) * 32} REINICIADO`;
                    return;
                }
            }

            // AutoMix: la mezcla arranca N compases antes del compás de salida (por defecto 1, como el export MP3)
            const mixLen = getAutomixPrefs().bars * secondsPerBar;
            const exitBarVal = (curTrack && curTrack.exitBar) ? parseInt(curTrack.exitBar) : null;
            const exitTimeSeconds = exitBarVal ? trackBarSeconds(curTrack, exitBarVal, activeDeck) : duration;
            const targetExitTime = (exitTimeSeconds && exitTimeSeconds > mixLen && exitTimeSeconds <= duration) ? exitTimeSeconds : duration;
            const mixStart = targetExitTime - mixLen;
            const deckLoop = window.djDecks && window.djDecks.D[activeDeck].loop;

            if (isAutoMixEnabled && !isLoop32Active && !deckLoop && !isTransitioning && !transitionTimer
                && currentTime < targetExitTime && mixStart - currentTime <= 0.9) {
                scheduleAutoTransition(mixStart);
            }
        }
    }, 500);
}

function getAutomixPrefs() {
    if (window.djDecks) return window.djDecks.automixPrefs();
    return { bars: 1, sync: false, bassSwap: false, tempoReturn: false };
}

// Programa la mezcla para que arranque justo en el compás calculado
function scheduleAutoTransition(mixStart) {
    const player = playerFor(activeDeck);
    let delay = 0;
    if (deckModeOf(activeDeck) === 'local' && player) {
        delay = Math.max(0, (mixStart - player.currentTime) / (player.playbackRate || 1));
    }
    transitionTimer = setTimeout(() => {
        transitionTimer = null;
        if (!isAutoMixEnabled || !isPlaying || isTransitioning) return;
        // Si el usuario volvió atrás en el tema, se reprograma en el próximo ciclo
        if (deckModeOf(activeDeck) === 'local' && player && player.currentTime < mixStart - 0.12) return;
        startAutoCrossfadeTransition();
    }, delay * 1000);
}

// Mezcla automática entre decks: sincroniza tempo y fase, opcional intercambio de graves
let isTransitioning = false;
function startAutoCrossfadeTransition() {
    if (isTransitioning || !setlist.length) return;
    cancelScheduledTransition();
    isTransitioning = true;

    const prefs = getAutomixPrefs();
    const decks = window.djDecks;
    const engine = (window.djEngine && window.djEngine.ready) ? window.djEngine : null;
    const fromDeck = activeDeck;
    const toDeck = idleDeckId();
    const fromPlayer = playerFor(fromDeck);
    const toPlayer = playerFor(toDeck);
    const currentTrack = setlist[activeTrackIndex];
    const nextIndex = (activeTrackIndex + 1) % setlist.length;
    const nextTrack = setlist[nextIndex];
    const grid = decks ? decks.gridFor(currentTrack, decks.D[fromDeck]) : { bar: 240 / (parseFloat(currentTrack.bpm) || 120) };
    const fromRate = (fromPlayer && deckModeOf(fromDeck) === 'local' && fromPlayer.playbackRate) || 1;
    const mixSeconds = Math.max(0.5, prefs.bars * grid.bar / fromRate);
    const bothLocal = deckModeOf(fromDeck) === 'local' && deckModeOf(toDeck) === 'local' && toPlayer && toPlayer.src;
    const useSync = !!(prefs.sync && decks && bothLocal);
    const useBassSwap = !!(prefs.bassSwap && engine && bothLocal && prefs.bars >= 2);

    document.getElementById("status-text").textContent = `MEZCLANDO (${prefs.bars} COMPÁS${prefs.bars > 1 ? 'ES' : ''})...`;

    // ¡Mostrar anticipadamente la tablatura del PRÓXIMO TEMA apenas arranca el automix!
    if (nextTrack) {
        renderTabs(nextTrack, true);
        const sectionBadge = document.getElementById("current-section-badge");
        if (sectionBadge) sectionBadge.textContent = `⚡ PREPARANDO PRÓXIMO: ${nextTrack.title}`;
    }

    // Entrada exacta del próximo tema (compás de entrada sobre su beatgrid)
    const nextEntrySeconds = trackBarSeconds(nextTrack, parseInt(nextTrack.entryBar) || 1, toDeck);

    if (deckModeOf(toDeck) === 'local' && toPlayer && toPlayer.src) {
        if (useSync) decks.matchTempo(toDeck, fromDeck);
        if (useBassSwap) engine.deck(toDeck).toggleKill('low', true);
        if (toPlayer.readyState >= 1) toPlayer.currentTime = nextEntrySeconds;
        else seekLocalPlayerSafely(toPlayer, nextEntrySeconds);
        toPlayer.play()
            .then(() => {
                // Alinea los compases apenas arranca (corrige la latencia de arranque del reproductor)
                if (useSync) setTimeout(() => { if (isTransitioning) decks.alignPhase(toDeck, fromDeck, true); }, 120);
            })
            .catch(err => console.warn('No se pudo reproducir el tema entrante:', err));
        // Corrección continua de fase mientras dura la mezcla
        if (useSync) decks.setSync(toDeck, true);
    } else {
        const yt = ytPlayerFor(toDeck);
        if (yt && ytApiReady) {
            yt.seekTo(nextEntrySeconds, true);
            if (yt.playVideo) yt.playVideo();
        }
    }
    document.getElementById(toDeck === 'A' ? "hud-deck-a" : "hud-deck-b").classList.add("active-deck");

    // Crossfader de un extremo al otro durante la mezcla (con temporizador: sigue aunque la pestaña quede de fondo)
    const startFader = crossfaderValue;
    const targetFader = fromDeck === 'A' ? 100 : 0;
    const t0 = performance.now();
    let swapped = false;
    const faderInterval = setInterval(() => {
        const k = Math.min(1, (performance.now() - t0) / (mixSeconds * 1000));
        crossfaderValue = startFader + (targetFader - startFader) * k;
        document.getElementById("crossfader").value = crossfaderValue;
        updateDeckVolumes();
        if (useBassSwap && !swapped && k >= 0.5) {
            swapped = true;
            engine.deck(toDeck).toggleKill('low', false);
            engine.deck(fromDeck).toggleKill('low', true);
        }
        if (k < 1) return;

        clearInterval(faderInterval);
        crossfaderValue = targetFader;
        document.getElementById("crossfader").value = crossfaderValue;
        updateDeckVolumes();

        // Fin de la mezcla
        if (fromPlayer) fromPlayer.pause();
        const ytFrom = ytPlayerFor(fromDeck);
        if (ytFrom && ytFrom.pauseVideo && ytApiReady) ytFrom.pauseVideo();
        document.getElementById(fromDeck === 'A' ? "hud-deck-a" : "hud-deck-b").classList.remove("active-deck");
        if (useBassSwap) {
            engine.deck(fromDeck).toggleKill('low', false);
            if (!swapped) engine.deck(toDeck).toggleKill('low', false);
        }
        if (useSync) {
            decks.setSync(toDeck, false);
            // Volver de a poco al tempo original del tema (16 compases)
            if (prefs.tempoReturn) decks.glideToNative(toDeck, 16 * decks.deckGrid(toDeck).bar);
        }

        activeDeck = toDeck;
        activeTrackIndex = nextIndex;
        isTransitioning = false;
        // Prepara el próximo tema en el deck que se liberó, sin tocar el que suena
        loadTrack(activeTrackIndex);
        document.getElementById("status-text").textContent = `DECK ${activeDeck} ACTIVO`;
    }, 25);
}

// Trigger next track immediately or initiate automated crossfade
function triggerNextOrCrossfade() {
    if (isAutoMixEnabled) {
        startAutoCrossfadeTransition();
    } else {
        const nextIndex = (activeTrackIndex + 1) % setlist.length;
        loadTrack(nextIndex);
    }
}

function handleTrackEnd() {
    if (!isTransitioning) {
        const nextIndex = (activeTrackIndex + 1) % setlist.length;
        loadTrack(nextIndex);
    }
}

function playPreviousTrack() {
    const prevIndex = (activeTrackIndex - 1 + setlist.length) % setlist.length;
    loadTrack(prevIndex);
}

// Format Tab view
function renderTabs(track, isEarlyPreview = false) {
    const tabContent = document.getElementById("tab-content");
    tabContent.innerHTML = "";

    if (isEarlyPreview) {
        const previewBanner = document.createElement("div");
        previewBanner.style.cssText = "background: linear-gradient(135deg, #ef4444, #b91c1c); color: #fff; padding: 10px 14px; border-radius: 8px; margin-bottom: 15px; font-weight: bold; font-size: 0.9rem; display: flex; align-items: center; gap: 10px; box-shadow: 0 4px 12px rgba(239, 68, 68, 0.4); border: 1px solid #f87171;";
        previewBanner.innerHTML = `<i class="fa-solid fa-forward-step fa-bounce"></i> <span><b>ENTRADA INMINENTE (AUTOMIX EN CURSO):</b> Prepárate para tocar <b>${track.title}</b> (${track.bpm} BPM | ${track.key || 'Gm'})</span>`;
        tabContent.appendChild(previewBanner);
    }

    if (!track.tabs || track.tabs.length === 0) {
        tabContent.innerHTML = `
            <div class="tab-placeholder">
                <i class="fa-solid fa-guitar"></i>
                <p>No hay tablatura disponible para este tema.</p>
            </div>
        `;
        return;
    }

    track.tabs.forEach((tab, index) => {
        const block = document.createElement("div");
        block.className = "tab-block";
        block.id = `tab-block-${index}`;
        block.dataset.time = tab.time;

        const lines = tab.text.replace(/\r/g, "").split("\n");
        let htmlLines = "";
        lines.forEach(line => {
            let htmlLine = '<div class="tab-string">';
            for (let i = 0; i < line.length; i++) {
                htmlLine += `<span class="tab-char" data-col="${i}">${line[i]}</span>`;
            }
            htmlLine += '</div>';
            htmlLines += htmlLine;
        });

        block.innerHTML = `
            <div class="tab-header">${tab.section} (Segundo ${tab.time}s)</div>
            <div class="tab-body">${htmlLines}</div>
        `;
        tabContent.appendChild(block);
    });
}

// Synced scrolling highlight of active section
function syncTabsScroll(currentTime) {
    let track = setlist[activeTrackIndex];
    if (isTransitioning) {
        const nextIndex = (activeTrackIndex + 1) % setlist.length;
        track = setlist[nextIndex];
        currentTime = 0; // Al anticipar durante transición, resaltar desde el bloque 0
    }
    if (!track || !track.tabs) return;

    let activeBlockIndex = 0;
    
    // Find highest threshold smaller than current elapsed time
    for (let i = 0; i < track.tabs.length; i++) {
        if (currentTime >= track.tabs[i].time) {
            activeBlockIndex = i;
        }
    }

    // Highlight active block
    const allBlocks = document.querySelectorAll(".tab-block");
    allBlocks.forEach((block, idx) => {
        if (idx === activeBlockIndex) {
            block.classList.add("highlight");
            if (!isTransitioning) {
                document.getElementById("current-section-badge").textContent = `SECCIÓN: ${track.tabs[idx].section}`;
            }
            
            // Auto-scroll inside container
            if (isScrollSyncEnabled) {
                const viewer = document.getElementById("tab-viewer");
                viewer.scrollTop = block.offsetTop - 50;
            }

            // Highlighting character column
            const bpm = track.bpm || 120;
            const secondsPerBar = 240 / bpm;
            const patternDuration = 4 * secondsPerBar; // 4 bars loop
            const elapsed = currentTime - track.tabs[idx].time;
            const elapsedInPattern = elapsed >= 0 ? (elapsed % patternDuration) : 0;
            const frac = elapsedInPattern / patternDuration;

            // Highlight all spans with matching col in this block dynamically per string
            block.querySelectorAll(".tab-string").forEach(stringEl => {
                const charSpans = stringEl.querySelectorAll(".tab-char");
                if (charSpans.length > 3) {
                    const startIndex = 2; // Skip 'G|'
                    const hasTrailingPipe = charSpans[charSpans.length - 1].textContent === '|';
                    const endIndex = hasTrailingPipe ? charSpans.length - 2 : charSpans.length - 1;
                    const contentLength = endIndex - startIndex + 1;
                    const activeCol = startIndex + Math.floor(frac * contentLength);

                    charSpans.forEach(charSpan => {
                        const col = parseInt(charSpan.dataset.col);
                        if (col === activeCol) {
                            charSpan.classList.add("highlight-char");
                        } else {
                            charSpan.classList.remove("highlight-char");
                        }
                    });
                }
            });
        } else {
            block.classList.remove("highlight");
            block.querySelectorAll(".tab-char").forEach(charSpan => {
                charSpan.classList.remove("highlight-char");
            });
        }
    });
}

// Toggle Play/Pause Master Player State
function togglePlayPause() {
    ensureAudioEngine();
    isPlaying = !isPlaying;
    const playBtn = document.getElementById("btn-play-pause");

    if (isPlaying) {
        playBtn.innerHTML = '<i class="fa-solid fa-pause"></i> PAUSE';
        playBtn.classList.add("playing");
        
        if (activeDeck === 'A') {
            if (deckModeA === 'local' && localPlayerA) localPlayerA.play();
            else if (playerA && playerA.playVideo && ytApiReady) playerA.playVideo();
        } else {
            if (deckModeB === 'local' && localPlayerB) localPlayerB.play();
            else if (playerB && playerB.playVideo && ytApiReady) playerB.playVideo();
        }
        
        startProgressTracking();
        document.getElementById("status-text").textContent = `REPRODUCIENDO DECK ${activeDeck}`;
    } else {
        playBtn.innerHTML = '<i class="fa-solid fa-play"></i> PLAY';
        playBtn.classList.remove("playing");
        
        cancelScheduledTransition();
        // Pause both local players
        if (localPlayerA) localPlayerA.pause();
        if (localPlayerB) localPlayerB.pause();
        
        // Pause both YouTube players
        if (playerA && playerA.pauseVideo && ytApiReady) playerA.pauseVideo();
        if (playerB && playerB.pauseVideo && ytApiReady) playerB.pauseVideo();
        
        if (trackingInterval) clearInterval(trackingInterval);
        document.getElementById("status-text").textContent = "SET EN PAUSA";
    }
}

// Dynamic Visualizer Drawing Loop (Recreates reactive audio beats)
function initCanvas() {
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    drawVisualizer();
}

function resizeCanvas() {
    if (canvasActive) {
        const rectActive = canvasActive.getBoundingClientRect();
        canvasActive.width = rectActive.width;
        canvasActive.height = rectActive.height;
    }
    if (canvasNext) {
        const rectNext = canvasNext.getBoundingClientRect();
        canvasNext.width = rectNext.width;
        canvasNext.height = rectNext.height;
    }
}

function drawVisualizer() {
    animationFrameId = requestAnimationFrame(drawVisualizer);
    
    if (!canvasActive || !ctxActive || !canvasNext || !ctxNext) return;
    
    // Clear both canvases
    ctxActive.clearRect(0, 0, canvasActive.width, canvasActive.height);
    ctxNext.clearRect(0, 0, canvasNext.width, canvasNext.height);
    
    const now = Date.now();
 
    // 1. ACTIVE DECK VISUALIZER (Top Canvas)
    const bpmActive = setlist[activeTrackIndex] ? setlist[activeTrackIndex].bpm : 120;
    const beatDurationActive = 60000 / bpmActive;
    
    let beatPulseActive = 0;
    if (isPlaying) {
        const timeSinceLastBeat = (now - lastBeatTimeActive) % beatDurationActive;
        if (now - lastBeatTimeActive >= beatDurationActive) {
            lastBeatTimeActive = now;
        }
        beatPulseActive = Math.max(0, 1 - (timeSinceLastBeat / (beatDurationActive * 0.4)));
    }
 
    let colorActive = activeDeck === 'A' ? '236, 72, 153' : '6, 182, 212';
    if (isBassModeActive) colorActive = '16, 185, 129'; // Green in Bass Mode
 
    // Draw active wave
    ctxActive.lineWidth = isPlaying ? (2 + beatPulseActive * 3) : 1.5;
    ctxActive.strokeStyle = isPlaying ? `rgba(${colorActive}, ${0.2 + beatPulseActive * 0.7})` : `rgba(${colorActive}, 0.25)`;
    ctxActive.beginPath();
    const midYActive = canvasActive.height / 2;
    const sliceWidthActive = canvasActive.width / 40;
    for (let i = 0; i < 40; i++) {
        const x = i * sliceWidthActive;
        let amp = 0;
        if (isPlaying) {
            amp = Math.sin(i * 0.25 + now * 0.006) * 12 * (1 + beatPulseActive * 1.6);
        }
        if (i === 0) ctxActive.moveTo(x, midYActive + amp);
        else ctxActive.lineTo(x, midYActive + amp);
    }
    ctxActive.stroke();
 
    // Draw active spectrum bars
    const barWidthActive = (canvasActive.width / 64) - 2;
    const realSpectrum = (window.djEngine && window.djEngine.ready) ? window.djEngine.getSpectrum(realSpectrumBuf) : null;
    for (let i = 0; i < 64; i++) {
        const x = i * (barWidthActive + 2);
        let targetHeight = 1; // Flat line of 1px when paused
        if (isPlaying && realSpectrum) {
            // Espectro real del master (motor de audio)
            targetHeight = 1 + realSpectrum[i] * (canvasActive.height - 12);
        } else if (isPlaying) {
            targetHeight = 4 + Math.sin(i * 0.2 + now * 0.003) * 16;
            targetHeight += Math.random() * 12;
            if (i < 10) targetHeight *= (1.6 + beatPulseActive * 1.8);
            else targetHeight *= (1 + beatPulseActive * 0.4);
        }
        mockAudioFreqsActive[i] = mockAudioFreqsActive[i] * 0.78 + targetHeight * 0.22;
        const h = Math.min(canvasActive.height - 10, mockAudioFreqsActive[i]);
        const gradient = ctxActive.createLinearGradient(0, canvasActive.height, 0, canvasActive.height - h);
        gradient.addColorStop(0, `rgba(${colorActive}, 0.15)`);
        gradient.addColorStop(0.8, `rgba(${colorActive}, 0.5)`);
        gradient.addColorStop(1, `rgba(${colorActive}, 0.95)`);
        ctxActive.fillStyle = gradient;
        ctxActive.fillRect(x, canvasActive.height - h, barWidthActive, h);
    }

    // Draw conceptual dancing hologram in the center of the active visualizer!
    drawDancingHologram(ctxActive, canvasActive, colorActive, now, beatPulseActive, bpmActive);

    // 2. NEXT DECK VISUALIZER (Bottom Canvas)
    const nextIndex = (activeTrackIndex + 1) % setlist.length;
    const bpmNext = setlist[nextIndex] ? setlist[nextIndex].bpm : 120;
    const beatDurationNext = 60000 / bpmNext;
    
    let beatPulseNext = 0;
    if (isPlaying) {
        const timeSinceLastBeatNext = (now - lastBeatTimeNext) % beatDurationNext;
        if (now - lastBeatTimeNext >= beatDurationNext) {
            lastBeatTimeNext = now;
        }
        beatPulseNext = Math.max(0, 1 - (timeSinceLastBeatNext / (beatDurationNext * 0.4)));
    }
 
    // Next deck color is the opposite of the active deck
    const colorNext = activeDeck === 'A' ? '6, 182, 212' : '236, 72, 153';
 
    // Next Deck Visualizer draws a smooth, elegant floating dotted sine grid to represent "waiting state"
    ctxNext.lineWidth = 1.5;
    ctxNext.strokeStyle = `rgba(${colorNext}, 0.3)`;
    ctxNext.beginPath();
    const midYNext = canvasNext.height / 2;
    const sliceWidthNext = canvasNext.width / 50;
    
    for (let i = 0; i < 50; i++) {
        const x = i * sliceWidthNext;
        let amp = 0;
        if (isPlaying) {
            amp = Math.cos(i * 0.15 - now * 0.003) * 8 * (1 + beatPulseNext * 0.8);
            
            // Draw small circles/dots instead of a solid line for distinct aesthetic
            ctxNext.fillStyle = `rgba(${colorNext}, ${0.25 + beatPulseNext * 0.45})`;
            ctxNext.beginPath();
            ctxNext.arc(x, midYNext + amp, 2.5 + beatPulseNext * 2, 0, Math.PI * 2);
            ctxNext.fill();
        } else {
            // Draw a flat line of tiny static dim dots when paused
            ctxNext.fillStyle = `rgba(${colorNext}, 0.15)`;
            ctxNext.beginPath();
            ctxNext.arc(x, midYNext, 1.5, 0, Math.PI * 2);
            ctxNext.fill();
        }
    }
 
    // Draw active background spectrum for next track (lower amplitude, smoother transition)
    const barWidthNext = (canvasNext.width / 64) - 2;
    for (let i = 0; i < 64; i++) {
        const x = i * (barWidthNext + 2);
        let targetHeight = 1; // Flat when paused
        if (isPlaying) {
            targetHeight = 2 + Math.sin(i * 0.15 + now * 0.002) * 10;
            targetHeight += Math.random() * 6;
            targetHeight *= (0.7 + beatPulseNext * 0.3);
        }
        mockAudioFreqsNext[i] = mockAudioFreqsNext[i] * 0.85 + targetHeight * 0.15;
        const h = Math.min(canvasNext.height - 12, mockAudioFreqsNext[i]);
        
        ctxNext.fillStyle = `rgba(${colorNext}, ${0.08 + (h / canvasNext.height) * 0.35})`;
        ctxNext.fillRect(x, canvasNext.height - h, barWidthNext, h);
    }
}

// Hardcoded Google Sheets URL (Changed to local CSV file)
const SHEETS_CSV_URL = "setlist.csv";

// Google Sheets list direct synchronization
function importFromSheets(isManual = true) {
    const btn = document.getElementById("btn-import");
    const originalText = btn.innerHTML;
    
    // UI Visual feedback
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i> SINCRONIZANDO...';
    document.getElementById("status-text").textContent = "CONECTANDO Y REESCRITIENDO SETLIST...";

    fetch(SHEETS_CSV_URL + "?t=" + Date.now(), { cache: "no-store" })
        .then(res => {
            if (!res.ok) throw new Error("No se pudo descargar la hoja.");
            return res.text();
        })
        .then(csvText => {
            parseCSVToSetlist(csvText, isManual);
            document.getElementById("status-text").textContent = "SETLIST ACTUALIZADO";
        })
        .catch(err => {
            console.error(err);
            if (isManual) {
                alert("Error al cargar la hoja. Verifica tu conexión de red o el estado de compartir.");
            }
            document.getElementById("status-text").textContent = "ERROR DE CONEXIÓN";
        })
        .finally(() => {
            btn.disabled = false;
            btn.innerHTML = originalText;
        });
}

// Database of realistic professional bass tablatures for your specific tracks
const BASS_TABS_DATABASE = {
    "intro (tale of us style edit)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Am (8m))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--0~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Am (8m))",
            "text": "G|--------------------------------|\nD|----------------2---------------|\nA|0-------------------------------|\nE|--------------------------------|"
        }
    ],
    "to the sun (deep house)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Fm (4m))",
            "text": "A|----------------------------------|\nE|--1~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Fm (4m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------3---------------|\nE|1-------------------------------|"
        }
    ],
    "riders on the storm (deep progressive mix)": [
        {
            "time": 0,
            "section": "GROOVE BASE (G#m (1m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------6-------6-------6-------6-|\nE|4---4---4---4---4---4---4---4---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (G#m (1m))",
            "text": "G|--------------------------------|\nD|---6---6---6---6---6---6---6---6|\nA|------------2---------------2---|\nE|4-4-4-4-4-4---4-4-4-4-4-4-4---4-|"
        }
    ],
    "ameno": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (G#m (1m))",
            "text": "A|----------------------------------|\nE|--4~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (G#m (1m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------6---------------|\nE|4-------------------------------|"
        }
    ],
    "running out (angelo ferreri 'glitter' mix - radio edit)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Em (9m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------2-------2-------2-------2-|\nE|0---0---0---0---0---0---0---0---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Em (9m))",
            "text": "G|--------------------------------|\nD|---2---2---2---2---2---2---2---2|\nA|------------10--------------10--|\nE|0-0-0-0-0-0---0-0-0-0-0-0-0---0-|"
        }
    ],
    "tame impala - let it happen (omnom remix)": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (C# (3d))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|4---4---4---4---4---4---4---4---|\nE|--------------------------------|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (C# (3d))",
            "text": "G|--------------------------------|\nD|---6---6---6---6---6---6---6---6|\nA|4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-|\nE|--------------------------------|"
        }
    ],
    "jamaican (bam bam)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Am (8m))",
            "text": "G|--------------------------------|\nD|------2-------2-------2-------2-|\nA|0---0---0---0---0---0---0---0---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Am (8m))",
            "text": "G|---2---2---2---2---2---2---2---2|\nD|------------10--------------10--|\nA|0-0-0-0-0-0---0-0-0-0-0-0-0---0-|\nE|--------------------------------|"
        }
    ],
    "samba": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (C# (3d))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|4---4---4---4---4---4---4---4---|\nE|--------------------------------|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (C# (3d))",
            "text": "G|--------------------------------|\nD|---6---6---6---6---6---6---6---6|\nA|4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-|\nE|--------------------------------|"
        }
    ],
    "gravity (edit) (con laura korinth)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------5-------5-------5-------5-|\nE|3---3---3---3---3---3---3---3---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Gm (6m))",
            "text": "G|--------------------------------|\nD|---5---5---5---5---5---5---5---5|\nA|------------1---------------1---|\nE|3-3-3-3-3-3---3-3-3-3-3-3-3---3-|"
        }
    ],
    "jamiroquai - blow your mind (never dull edit)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Am (8m))",
            "text": "G|--------------------------------|\nD|------2-------2-------2-------2-|\nA|0---0---0---0---0---0---0---0---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Am (8m))",
            "text": "G|---2---2---2---2---2---2---2---2|\nD|------------10--------------10--|\nA|0-0-0-0-0-0---0-0-0-0-0-0-0---0-|\nE|--------------------------------|"
        }
    ],
    "wait for you": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (D#m (2m))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--6~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (D#m (2m))",
            "text": "G|--------------------------------|\nD|----------------8---------------|\nA|6-------------------------------|\nE|--------------------------------|"
        }
    ],
    "good memories": [
        {
            "time": 0,
            "section": "GROOVE BASE (E (12d))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------2-------2-------2-------2-|\nE|0---0---0---0---0---0---0---0---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (E (12d))",
            "text": "G|--------------------------------|\nD|---2---2---2---2---2---2---2---2|\nA|------------11--------------11--|\nE|0-0-0-0-0-0---0-0-0-0-0-0-0---0-|"
        }
    ],
    "ninetoes - finder": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (Am (8m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|0---0---0---0---0---0---0---0---|\nE|--------------------------------|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (Am (8m))",
            "text": "G|--------------------------------|\nD|---2---2---2---2---2---2---2---2|\nA|0-0-0-0-0-0-0-0-0-0-0-0-0-0-0-0-|\nE|--------------------------------|"
        }
    ],
    "lipstick": [
        {
            "time": 0,
            "section": "GROOVE BASE (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------5-------5-------5-------5-|\nE|3---3---3---3---3---3---3---3---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Gm (6m))",
            "text": "G|--------------------------------|\nD|---5---5---5---5---5---5---5---5|\nA|------------1---------------1---|\nE|3-3-3-3-3-3---3-3-3-3-3-3-3---3-|"
        }
    ],
    "ain't no sunshine (house of prayers poolside edit)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Gm (6m))",
            "text": "A|----------------------------------|\nE|--3~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------5---------------|\nE|3-------------------------------|"
        }
    ],
    "daft punk - around the world (yayo disco mix)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Fm (4m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------3-------3-------3-------3-|\nE|1---1---1---1---1---1---1---1---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Fm (4m))",
            "text": "G|--------------------------------|\nD|---3---3---3---3---3---3---3---3|\nA|------------11--------------11--|\nE|1-1-1-1-1-1---1-1-1-1-1-1-1---1-|"
        }
    ],
    "take five": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (D#m (2m))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--6~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (D#m (2m))",
            "text": "G|--------------------------------|\nD|----------------8---------------|\nA|6-------------------------------|\nE|--------------------------------|"
        }
    ],
    "self control (con lilly)": [
        {
            "time": 0,
            "section": "GROOVE BASE (F#m (11m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------4-------4-------4-------4-|\nE|2---2---2---2---2---2---2---2---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (F#m (11m))",
            "text": "G|--------------------------------|\nD|---4---4---4---4---4---4---4---4|\nA|------------0---------------0---|\nE|2-2-2-2-2-2---2-2-2-2-2-2-2---2-|"
        }
    ],
    "mina kupenda": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (F#m (11m))",
            "text": "A|----------------------------------|\nE|--2~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (F#m (11m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------4---------------|\nE|2-------------------------------|"
        }
    ],
    "vintage culture-pink floyd   another brick in the wall  remix": [
        {
            "time": 0,
            "section": "GROOVE BASE (F#m (11m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------4-------4-------4-------4-|\nE|2---2---2---2---2---2---2---2---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (F#m (11m))",
            "text": "G|--------------------------------|\nD|---4---4---4---4---4---4---4---4|\nA|------------0---------------0---|\nE|2-2-2-2-2-2---2-2-2-2-2-2-2---2-|"
        }
    ],
    "lana del rey - summertime sadness (zeno altea afro house remix)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (C# (3d))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--4~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (C# (3d))",
            "text": "G|--------------------------------|\nD|----------------6---------------|\nA|4-------------------------------|\nE|--------------------------------|"
        }
    ],
    "domino": [
        {
            "time": 0,
            "section": "GROOVE BASE (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------5-------5-------5-------5-|\nE|3---3---3---3---3---3---3---3---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Gm (6m))",
            "text": "G|--------------------------------|\nD|---5---5---5---5---5---5---5---5|\nA|------------1---------------1---|\nE|3-3-3-3-3-3---3-3-3-3-3-3-3---3-|"
        }
    ],
    "pepas (tiësto remix)": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (D (10d))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|5---5---5---5---5---5---5---5---|\nE|--------------------------------|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (D (10d))",
            "text": "G|--------------------------------|\nD|---7---7---7---7---7---7---7---7|\nA|5-5-5-5-5-5-5-5-5-5-5-5-5-5-5-5-|\nE|--------------------------------|"
        }
    ],
    "blue monday (melodic techno edit)": [
        {
            "time": 0,
            "section": "GROOVE BASE (G (9d))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------5-------5-------5-------5-|\nE|3---3---3---3---3---3---3---3---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (G (9d))",
            "text": "G|--------------------------------|\nD|---5---5---5---5---5---5---5---5|\nA|------------2---------------2---|\nE|3-3-3-3-3-3---3-3-3-3-3-3-3---3-|"
        }
    ],
    "hans zimmer - time (tale of us edit) [free download]": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (Am (8m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|0---0---0---0---0---0---0---0---|\nE|--------------------------------|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (Am (8m))",
            "text": "G|--------------------------------|\nD|---2---2---2---2---2---2---2---2|\nA|0-0-0-0-0-0-0-0-0-0-0-0-0-0-0-0-|\nE|--------------------------------|"
        }
    ],
    "enjoy the silence (timo maas extended remix)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Gm (6m))",
            "text": "A|----------------------------------|\nE|--3~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------5---------------|\nE|3-------------------------------|"
        }
    ],
    "i don't care": [
        {
            "time": 0,
            "section": "GROOVE BASE (Dm (7m))",
            "text": "G|--------------------------------|\nD|------7-------7-------7-------7-|\nA|5---5---5---5---5---5---5---5---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Dm (7m))",
            "text": "G|---7---7---7---7---7---7---7---7|\nD|------------3---------------3---|\nA|5-5-5-5-5-5---5-5-5-5-5-5-5---5-|\nE|--------------------------------|"
        }
    ],
    "world hold on (children of the sky) (fisher rework) (con steve edwards)": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (G#m (1m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|--------------------------------|\nE|4---4---4---4---4---4---4---4---|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (G#m (1m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|---6---6---6---6---6---6---6---6|\nE|4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-|"
        }
    ],
    "too cool to be careless": [
        {
            "time": 0,
            "section": "GROOVE BASE (F#m (11m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------4-------4-------4-------4-|\nE|2---2---2---2---2---2---2---2---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (F#m (11m))",
            "text": "G|--------------------------------|\nD|---4---4---4---4---4---4---4---4|\nA|------------0---------------0---|\nE|2-2-2-2-2-2---2-2-2-2-2-2-2---2-|"
        }
    ],
    "creep (extended mix)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Gm (6m))",
            "text": "A|----------------------------------|\nE|--3~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------5---------------|\nE|3-------------------------------|"
        }
    ],
    "california dreamin' (vintage culture remix) (con high jinx)": [
        {
            "time": 0,
            "section": "GROOVE BASE (C# (3d))",
            "text": "G|--------------------------------|\nD|------6-------6-------6-------6-|\nA|4---4---4---4---4---4---4---4---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (C# (3d))",
            "text": "G|---6---6---6---6---6---6---6---6|\nD|------------3---------------3---|\nA|4-4-4-4-4-4---4-4-4-4-4-4-4---4-|\nE|--------------------------------|"
        }
    ],
    "touch me (radio edit) (con cassandra)": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (Em (9m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|--------------------------------|\nE|0---0---0---0---0---0---0---0---|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (Em (9m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|---2---2---2---2---2---2---2---2|\nE|0-0-0-0-0-0-0-0-0-0-0-0-0-0-0-0-|"
        }
    ],
    "somebody (con kimbra y sante sansone)": [
        {
            "time": 0,
            "section": "GROOVE BASE (D (10d))",
            "text": "G|--------------------------------|\nD|------7-------7-------7-------7-|\nA|5---5---5---5---5---5---5---5---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (D (10d))",
            "text": "G|---7---7---7---7---7---7---7---7|\nD|------------4---------------4---|\nA|5-5-5-5-5-5---5-5-5-5-5-5-5---5-|\nE|--------------------------------|"
        }
    ],
    "swagger": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (C# (3d))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|4---4---4---4---4---4---4---4---|\nE|--------------------------------|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (C# (3d))",
            "text": "G|--------------------------------|\nD|---6---6---6---6---6---6---6---6|\nA|4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-4-|\nE|--------------------------------|"
        }
    ],
    "upside down": [
        {
            "time": 0,
            "section": "GROOVE BASE (C (8d))",
            "text": "G|--------------------------------|\nD|------5-------5-------5-------5-|\nA|3---3---3---3---3---3---3---3---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (C (8d))",
            "text": "G|---5---5---5---5---5---5---5---5|\nD|------------2---------------2---|\nA|3-3-3-3-3-3---3-3-3-3-3-3-3---3-|\nE|--------------------------------|"
        }
    ],
    "cada vez (jerry ropero's avant garde mix)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Dm (7m))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--5~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Dm (7m))",
            "text": "G|--------------------------------|\nD|----------------7---------------|\nA|5-------------------------------|\nE|--------------------------------|"
        }
    ],
    "don't you want me (hooj mix)": [
        {
            "time": 0,
            "section": "GROOVE BASE (D (10d))",
            "text": "G|--------------------------------|\nD|------7-------7-------7-------7-|\nA|5---5---5---5---5---5---5---5---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (D (10d))",
            "text": "G|---7---7---7---7---7---7---7---7|\nD|------------4---------------4---|\nA|5-5-5-5-5-5---5-5-5-5-5-5-5---5-|\nE|--------------------------------|"
        }
    ],
    "comfortably numb (maceo plex style edit)": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|--------------------------------|\nE|3---3---3---3---3---3---3---3---|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|---5---5---5---5---5---5---5---5|\nE|3-3-3-3-3-3-3-3-3-3-3-3-3-3-3-3-|"
        }
    ],
    "sweet dreams (steve angello remix)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Cm (5m))",
            "text": "G|--------------------------------|\nD|------5-------5-------5-------5-|\nA|3---3---3---3---3---3---3---3---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Cm (5m))",
            "text": "G|---5---5---5---5---5---5---5---5|\nD|------------1---------------1---|\nA|3-3-3-3-3-3---3-3-3-3-3-3-3---3-|\nE|--------------------------------|"
        }
    ],
    "haddaway - what is love (kyoma afro house remix)": [
        {
            "time": 0,
            "section": "PEDAL DE TENSIÓN (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|--------------------------------|\nE|3---3---3---3---3---3---3---3---|"
        },
        {
            "time": 24,
            "section": "PULSO PROGRESSIVE (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|---5---5---5---5---5---5---5---5|\nE|3-3-3-3-3-3-3-3-3-3-3-3-3-3-3-3-|"
        }
    ],
    "u r": [
        {
            "time": 0,
            "section": "GROOVE BASE (C# (3d))",
            "text": "G|--------------------------------|\nD|------6-------6-------6-------6-|\nA|4---4---4---4---4---4---4---4---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (C# (3d))",
            "text": "G|---6---6---6---6---6---6---6---6|\nD|------------3---------------3---|\nA|4-4-4-4-4-4---4-4-4-4-4-4-4---4-|\nE|--------------------------------|"
        }
    ],
    "thomas bangalter - club soda [high quality]": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Gm (6m))",
            "text": "A|----------------------------------|\nE|--3~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Gm (6m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------5---------------|\nE|3-------------------------------|"
        }
    ],
    "lost & found": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Am (8m))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--0~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Am (8m))",
            "text": "G|--------------------------------|\nD|----------------2---------------|\nA|0-------------------------------|\nE|--------------------------------|"
        }
    ],
    "all parties": [
        {
            "time": 0,
            "section": "GROOVE BASE (F#m (11m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------4-------4-------4-------4-|\nE|2---2---2---2---2---2---2---2---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (F#m (11m))",
            "text": "G|--------------------------------|\nD|---4---4---4---4---4---4---4---4|\nA|------------0---------------0---|\nE|2-2-2-2-2-2---2-2-2-2-2-2-2---2-|"
        }
    ],
    "hale bopp (maceo plex edit)": [
        {
            "time": 0,
            "section": "GROOVE BASE (F#m (11m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------4-------4-------4-------4-|\nE|2---2---2---2---2---2---2---2---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (F#m (11m))",
            "text": "G|--------------------------------|\nD|---4---4---4---4---4---4---4---4|\nA|------------0---------------0---|\nE|2-2-2-2-2-2---2-2-2-2-2-2-2---2-|"
        }
    ],
    "animals (radio edit)": [
        {
            "time": 0,
            "section": "GROOVE BASE (Fm (4m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|------3-------3-------3-------3-|\nE|1---1---1---1---1---1---1---1---|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Fm (4m))",
            "text": "G|--------------------------------|\nD|---3---3---3---3---3---3---3---3|\nA|------------11--------------11--|\nE|1-1-1-1-1-1---1-1-1-1-1-1-1---1-|"
        }
    ],
    "apollo (con amba shepherd)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (A (11d))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--0~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (A (11d))",
            "text": "G|--------------------------------|\nD|----------------2---------------|\nA|0-------------------------------|\nE|--------------------------------|"
        }
    ],
    "reason": [
        {
            "time": 0,
            "section": "GROOVE BASE (Bm (10m))",
            "text": "G|--------------------------------|\nD|------4-------4-------4-------4-|\nA|2---2---2---2---2---2---2---2---|\nE|--------------------------------|"
        },
        {
            "time": 16,
            "section": "SLAP / FUNK DRIVE (Bm (10m))",
            "text": "G|---4---4---4---4---4---4---4---4|\nD|------------0---------------0---|\nA|2-2-2-2-2-2---2-2-2-2-2-2-2---2-|\nE|--------------------------------|"
        }
    ],
    "morning coffee (con jitwam)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (C (8d))",
            "text": "G|----------------------------------|\nD|----------------------------------|\nA|--3~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\nE|----------------------------------|"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (C (8d))",
            "text": "G|--------------------------------|\nD|----------------5---------------|\nA|3-------------------------------|\nE|--------------------------------|"
        }
    ],
    "la ultima lagrima (instrumental)": [
        {
            "time": 0,
            "section": "ATMÓSFERA FLOTANTE (Em (9m))",
            "text": "A|----------------------------------|\nE|--0~~~~~~~~~~~~~~~~~~~~~~~~~~~~~|\n"
        },
        {
            "time": 32,
            "section": "ENTRADA SUTIL (Em (9m))",
            "text": "G|--------------------------------|\nD|--------------------------------|\nA|----------------2---------------|\nE|0-------------------------------|"
        }
    ]
};





// Dynamic Bass Tabs Generator based on Harmonic Key and Layer
function getRootNoteForKey(key) {
    if (!key) return { string: 'E', fret: '0' };
    const norm = key.toLowerCase().trim();
    if (norm.includes("am") || norm.includes("a min") || norm.includes("8m")) return { string: 'E', fret: '5' };
    if (norm.includes("bm") || norm.includes("b min") || norm.includes("10m")) return { string: 'E', fret: '7' };
    if (norm.includes("cm") || norm.includes("c min") || norm.includes("5m")) return { string: 'A', fret: '3' };
    if (norm.includes("c#m") || norm.includes("c# min") || norm.includes("12m") || norm.includes("dbm")) return { string: 'A', fret: '4' };
    if (norm.includes("dm") || norm.includes("d min") || norm.includes("7m")) return { string: 'A', fret: '5' };
    if (norm.includes("ebm") || norm.includes("eb min") || norm.includes("2m") || norm.includes("d#m")) return { string: 'A', fret: '6' };
    if (norm.includes("em") || norm.includes("e min") || norm.includes("9m")) return { string: 'E', fret: '0' };
    if (norm.includes("fm") || norm.includes("f min") || norm.includes("4m")) return { string: 'E', fret: '1' };
    if (norm.includes("f#m") || norm.includes("f# min") || norm.includes("11m") || norm.includes("gbm")) return { string: 'E', fret: '2' };
    if (norm.includes("gm") || norm.includes("g min") || norm.includes("6m")) return { string: 'E', fret: '3' };
    if (norm.includes("g#m") || norm.includes("g# min") || norm.includes("1m") || norm.includes("abm")) return { string: 'E', fret: '4' };
    
    // Support major keys
    if (norm.includes("c mayor") || norm.includes("c major") || norm.includes("c maj")) return { string: 'A', fret: '3' };
    if (norm.includes("d mayor") || norm.includes("d major") || norm.includes("d maj")) return { string: 'A', fret: '5' };
    if (norm.includes("e mayor") || norm.includes("e major") || norm.includes("e maj")) return { string: 'E', fret: '0' };
    if (norm.includes("f mayor") || norm.includes("f major") || norm.includes("f maj")) return { string: 'E', fret: '1' };
    if (norm.includes("g mayor") || norm.includes("g major") || norm.includes("g maj") || norm.includes("g (9m)")) return { string: 'E', fret: '3' };
    if (norm.includes("a mayor") || norm.includes("a major") || norm.includes("a maj")) return { string: 'E', fret: '5' };
    if (norm.includes("b mayor") || norm.includes("b major") || norm.includes("b maj")) return { string: 'E', fret: '7' };
    return { string: 'E', fret: '0' };
}

function generateDynamicTabs(key, layer, entryBar, bpm) {
    const root = getRootNoteForKey(key);
    const s = root.string;
    const f = root.fret;
    const bpmVal = bpm || 120;
    const entry = entryBar || 16;

    const secondsPerBar = 240 / bpmVal;
    // Groove starts at entryBar (which is 1-indexed, so we subtract 1)
    const grooveStartTime = Math.round(Math.max(0, (entry - 1) * secondsPerBar));

    // Format line helper
    const formatLine = (strName) => {
        if (strName === s) {
            const repeatCount = f.length === 1 ? 16 : 8;
            let line = `${strName}|`;
            for (let i = 0; i < repeatCount; i++) {
                line += `-${f}`;
            }
            while (line.length < 36) {
                line += "-";
            }
            return line + "|";
        } else {
            return `${strName}|----------------------------------|`;
        }
    };

    // Format syncopated groove line helper
    const formatGrooveLine = (strName) => {
        if (strName === s) {
            let line = `${strName}|`;
            if (f.length === 1) {
                line += `--${f}---${f}-${f}---${f}---${f}-${f}---`;
            } else {
                line += `-${f}---${f}-${f}---${f}---${f}-${f}-`;
            }
            while (line.length < 36) {
                line += "-";
            }
            return line + "|";
        } else {
            return `${strName}|----------------------------------|`;
        }
    };

    const gLine = formatLine('G');
    const dLine = formatLine('D');
    const aLine = formatLine('A');
    const eLine = formatLine('E');
    const introText = `${gLine}\n${dLine}\n${aLine}\n${eLine}`;

    const gGroove = formatGrooveLine('G');
    const dGroove = formatGrooveLine('D');
    const aGroove = formatGrooveLine('A');
    const eGroove = formatGrooveLine('E');
    const grooveText = `${gGroove}\n${dGroove}\n${aGroove}\n${eGroove}`;

    const layerName = layer || "Textura";

    return [
        { time: 0, section: `INTRO - ${layerName.toUpperCase()} (${key})`, text: introText },
        { time: grooveStartTime, section: `GROOVE - ${layerName.toUpperCase()} (Bajo Real)`, text: grooveText }
    ];
}

function parseCSVToSetlist(csvText, isManual = true) {
    const lines = csvText.split(/\r?\n/);
    if (lines.length < 2) return;

    const newSetlist = [];
    
    // Mapeo inteligente de videos de YouTube según palabras clave (Resolución Completa)
    const ytLookup = {
        "morning coffee": "keK1cL_G180",
        "jamaican": "lH2rQyG_0pk",
        "touch me": "usqVAFNYmzg",
        "good memories": "0vsMolt8c0c",
        "wait for you": "Kjv9AxNwjyg",
        "blow your mind": "FeTqZWNxfWI",
        "mina kupenda": "sN97px4ecXw",
        "want it right now": "Lh24fLnalPc",
        "marathon": "kEaSr6lYrnA",
        "i don't care": "lYNVX8gKcnY",
        "lipstick": "p9ko0iyt1y8",
        "running out": "YHN_bZokp_U",
        "swagger": "lAvvTpegKDA",
        "u r": "2L_gp-q0468",
        "sunshine": "PUws2dZ0nxw",
        "hale bopp": "krYAl_Pp4ZQ",
        "creep": "Bv8Us4iPcjc",
        "enjoy the silence": "gI6fQ2IXMjE",
        "another brick": "_TBTzy8rigQ",
        "around the world": "43xHl5EBSTo",
        "temperatura": "-IhG8-kmpHo",
        "what is love": "OjJvlXqQg1I",
        "summertime sadness": "7z67WjLY5ro",
        "ameno": "Stl4cG30oro",
        "apollo": "q8kUckZ15fE",
        "animals": "CkRyaG4Mjik",
        "self control": "h6ISE-7VARE",
        "edge of desire": "PGC4eGW25lA",
        "cada vez": "p_mTqNBOoCo",
        "reason": "4desbXm4Qqo",
        "samba": "qnfACqMfMgY",
        "upside down": "GLSq89SC-q8",
        "all parties": "nwzQK8-mr9E",
        "don't you want me": "F91F81yqP5g",
        "finder": "2hC5ZmmCldc",
        "lost & found": "Fskf3uDawVQ",
        "club soda": "Y1oYV4LDeqE",
        "gravity": "TAxXRmwA40o",
        "time (tale of us": "SjkJFKe4-iQ",
        "domino": "CGBJVlY_yAY",
        "too cool to be careless": "LhxjP0hsQE8",
        "let it happen": "7fg12RzVGRo",
        "take five": "DIuP45SKa7Y",
        "california dreamin'": "bDbbkSgnrxE",
        "world hold on": "IZ36b3q1elI",
        "somebody": "s5R-tQ3sH0o",
        "pepas": "a8s9z689G7g",
        "to the sun": "j2yS27Z-Zg8",
        "luna de miel": "1Uq9Yj5Q3Jg",
        "la ultima lagrima": "a3xj1E4N8f0",
        "comfortably numb": "Jbjo-am1J7w",
        "sweet dreams": "cCt5puvhQXc",
        "intro (tale of us": "veHqJSC-9Lo",
        "riders on the storm": "869eu-DZzD4",
        "blue monday": "gI-4TRXePzw",
        "time to pretend": "8PR8E3NYRXU",
        "beat": "s9MszVE7aR4"
    };

    // Columnas exactas de la planilla del usuario:
    // Track, Artista, Capa, Energía, BPM, Clave Armónica, Entrada (Compás), Salida (Compás), Notas Teatrales/Visuales
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue;
        
        // Parseador simple de CSV con soporte para comillas
        const cells = [];
        let currentCell = "";
        let insideQuotes = false;
        
        for (let j = 0; j < line.length; j++) {
            const char = line[j];
            if (char === '"') {
                insideQuotes = !insideQuotes;
            } else if (char === ',' && !insideQuotes) {
                cells.push(currentCell.trim());
                currentCell = "";
            } else {
                currentCell += char;
            }
        }
        cells.push(currentCell.trim());

        if (cells.length >= 3 && cells[0]) {
            const title = cells[0];
            const artist = cells[1] || "Artista Desconocido";
            let layer = cells[2] || "Textura";
            const energy = parseInt(cells[3]) || 3;
            const bpm = parseFloat(cells[4]) || 124;
            const key = cells[5] || "Gm";
            const entryBar = parseInt(cells[6]) || 1;
            let exitBar = parseInt(cells[7]) || 64;
            let intro = cells[8] || "Base e introducción teatral cargada desde la planilla.";
            const libraryId = cells[9] || null;

            let youtubeId = null;
            const lowerTitle = title.toLowerCase();

            // Override estratégico para All Parties (Cimiento de improvisación x4)
            if (lowerTitle.includes("parties")) {
                layer = "Cimiento";
                exitBar = (exitBar - entryBar) * 4 + entryBar;
                intro = "IMPROVISACIÓN DE BAJO EN CURSO - SECCIÓN EXTENDIDA. " + intro + " (Duración de compases multiplicada x4 para tu solo e improvisación).";
            }
            for (let key in ytLookup) {
                if (lowerTitle.includes(key)) {
                    youtubeId = ytLookup[key];
                    break;
                }
            }

            // Buscar tablaturas en nuestra base de datos de bangers o generar por Capa
            let tabs = null;
            
            // Buscar correspondencia exacta o parcial en la base de datos
            for (let key in BASS_TABS_DATABASE) {
                if (lowerTitle.includes(key)) {
                    tabs = BASS_TABS_DATABASE[key];
                    break;
                }
            }

            // Si no se encuentra en la BD, autogenerar dinámicamente según la tonalidad del tema
            if (!tabs) {
                tabs = generateDynamicTabs(key, layer, entryBar, bpm);
            }

            newSetlist.push({
                id: `track-sheet-${i}`,
                title,
                artist,
                bpm,
                layer,
                energy,
                key,
                entryBar,
                exitBar,
                youtubeId,
                libraryId,
                duration: "5:00",
                durationSeconds: 300,
                intro,
                tabs,
                originalIndex: i
            });
        }
    }

    if (newSetlist.length > 0) {
        setlist = newSetlist;
        let savedIndex = parseInt(localStorage.getItem("dj_palooza_active_track")) || 0;
        if (savedIndex < 0 || savedIndex >= newSetlist.length) {
            savedIndex = 0;
        }
        activeTrackIndex = savedIndex;
        renderSetlist();
        loadTrack(savedIndex);
        if (isManual) {
            alert(`¡Setlist importado con éxito! Se cargaron ${newSetlist.length} temas.`);
        }
    }
}

// Helpers
function formatTime(secs) {
    const minutes = Math.floor(secs / 60);
    const seconds = Math.floor(secs % 60);
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// Maps Minor Keys (Standard & Camelot) to their corresponding Relative Major Key for live bass improvisation
function getRelativeMajor(key) {
    if (!key) return "C MAYOR";
    
    const normalized = key.toLowerCase().trim();
    
    // Check if it's already Major
    if (normalized.includes("mayor") || normalized.includes("major") || normalized.includes(" maj")) {
        return key.toUpperCase();
    }
    
    // Minor Key -> Relative Major Key Lookup
    const lookup = {
        "am": "C MAYOR", "a minor": "C MAYOR", "8m": "C MAYOR",
        "bbm": "Db MAYOR (C#)", "bb minor": "Db MAYOR (C#)", "a#m": "Db MAYOR (C#)", "a# minor": "Db MAYOR (C#)", "3m": "Db MAYOR (C#)",
        "bm": "D MAYOR", "b minor": "D MAYOR", "10m": "D MAYOR",
        "cm": "Eb MAYOR (D#)", "c minor": "Eb MAYOR (D#)", "5m": "Eb MAYOR (D#)",
        "c#m": "E MAYOR", "c# minor": "E MAYOR", "dbm": "E MAYOR", "db minor": "E MAYOR", "12m": "E MAYOR",
        "dm": "F MAYOR", "d minor": "F MAYOR", "7m": "F MAYOR",
        "d#m": "F# MAYOR (Gb)", "d# minor": "F# MAYOR (Gb)", "ebm": "F# MAYOR (Gb)", "eb minor": "F# MAYOR (Gb)", "2m": "F# MAYOR (Gb)",
        "em": "G MAYOR", "e minor": "G MAYOR", "9m": "G MAYOR",
        "fm": "Ab MAYOR (G#)", "f minor": "Ab MAYOR (G#)", "4m": "Ab MAYOR (G#)",
        "f#m": "A MAYOR", "f# minor": "A MAYOR", "gbm": "A MAYOR", "gb minor": "A MAYOR", "11m": "A MAYOR",
        "g#m": "B MAYOR", "g# minor": "B MAYOR", "abm": "B MAYOR", "ab minor": "B MAYOR", "1m": "B MAYOR",
        "gm": "Bb MAYOR (A#)", "g minor": "Bb MAYOR (A#)", "6m": "Bb MAYOR (A#)"
    };
    
    for (let k in lookup) {
        if (normalized.includes(k)) {
            return lookup[k];
        }
    }
    
    // If no minor matches found, clean it up and return as-is
    return key.toUpperCase();
}

// Web MIDI API Integration for Pioneer DDJ-WeGO
let midiAccess = null;
let activeMidiDevice = null;
let midiSelectedTrackIndex = 0; // Auxiliary pointer for browse knob selection

function initMIDI() {
    if (!navigator.requestMIDIAccess) {
        console.warn("[-] Web MIDI API no es soportada por este navegador. Intenta con Chrome o Edge.");
        updateMidiStatus("MIDI NO SOPORTADO", false);
        return;
    }

    navigator.requestMIDIAccess({ sysex: false })
        .then(onMIDISuccess, onMIDIFailure);
}

function onMIDISuccess(midiData) {
    midiAccess = midiData;
    console.log("[+] Acceso a Web MIDI exitoso.");
    
    // Escuchar cuando se conectan o desconectan dispositivos
    midiAccess.onstatechange = onMIDIStateChange;
    
    scanMidiDevices();
}

function onMIDIFailure(err) {
    console.error("[-] Error al solicitar acceso MIDI: ", err);
    updateMidiStatus("MIDI ERROR", false);
}

function onMIDIStateChange(event) {
    console.log(`[*] Cambio de estado MIDI: ${event.port.name} (${event.port.state})`);
    scanMidiDevices();
}

function scanMidiDevices() {
    const inputs = midiAccess.inputs.values();
    let foundDevice = null;

    for (let input = inputs.next(); input && !input.done; input = inputs.next()) {
        const name = input.value.name.toLowerCase();
        console.log(`[+] Dispositivo MIDI disponible: ${input.value.name}`);
        
        // Comprobar coincidencia inteligente para Pioneer WeGO
        if (name.includes("wego") || name.includes("pioneer") || name.includes("ddj")) {
            foundDevice = input.value;
        } else if (!foundDevice) {
            // Fallback: usar el primer dispositivo MIDI encontrado por si usa otro controlador
            foundDevice = input.value;
        }
    }

    if (foundDevice) {
        if (activeMidiDevice !== foundDevice) {
            activeMidiDevice = foundDevice;
            activeMidiDevice.onmidimessage = handleMIDIMessage;
            console.log(`[✔] Conectado a controlador físico: ${activeMidiDevice.name}`);
            updateMidiStatus(activeMidiDevice.name.toUpperCase(), true);
        }
    } else {
        activeMidiDevice = null;
        console.log("[-] No se encontraron controladores MIDI.");
        updateMidiStatus("MIDI DESCONECTADO", false);
    }
}

function updateMidiStatus(text, isConnected) {
    const badge = document.getElementById("midi-status");
    if (badge) {
        badge.innerHTML = `<i class="fa-solid fa-plug"></i> ${text}`;
        badge.classList.toggle("connected", isConnected);
    }
}

function triggerMidiFlash() {
    const badge = document.getElementById("midi-status");
    if (badge) {
        badge.classList.remove("activity");
        void badge.offsetWidth; // Trigger reflow to restart animation
        badge.classList.add("activity");
    }
}

function handleMIDIMessage(event) {
    // Los datos MIDI vienen en un array de 3 bytes: [Status, Note/CC, Value]
    const data = event.data;
    if (data.length < 3) return;

    const status = data[0];
    const data1 = data[1];
    const data2 = data[2];

    // Asignaciones aprendidas (MIDI LEARN) tienen prioridad sobre el mapeo fijo del WeGO
    if (window.djMidi && window.djMidi.handle(data)) {
        triggerMidiFlash();
        return;
    }

    // Log en consola de aprendizaje MIDI (MIDI Learn)
    console.log(`[MIDI WeGO] Status: ${status} (Canal ${status & 0xF}), Nota/CC: ${data1}, Valor: ${data2}`);
    triggerMidiFlash();

    // 1. CONTROL DE CROSSFADER (Moviendo el deslizador físico en el medio)
    // CC 31 es el estándar para crossfader de Pioneer DDJ-WeGO
    if ((status & 0xF0) === 0xB0 && data1 === 31) {
        crossfaderValue = Math.round((data2 / 127) * 100);
        const crossfaderEl = document.getElementById("crossfader");
        if (crossfaderEl) {
            crossfaderEl.value = crossfaderValue;
        }
        updateDeckVolumes();
        return;
    }

    // 2. BOTONES DE PLAY/PAUSE FÍSICOS (Botonera izquierda/derecha)
    // Play/Pause del Deck A suele ser la Nota 11 en Canal 1 (status 144)
    // Play/Pause del Deck B suele ser la Nota 11 en Canal 2 (status 145)
    if ((status === 144 || status === 145) && data1 === 11 && data2 > 0) { // Play/Pause de cada deck
        const deckId = status === 144 ? 'A' : 'B';
        const p = playerFor(deckId);
        const playingNow = deckId === activeDeck ? isPlaying : !!(p && !p.paused);
        setDeckPlaying(deckId, !playingNow);
        return;
    }

    // 3. FADERS DE VOLUMEN DE CANALES (Faders de canal del mezclador)
    // Deck A Fader: CC 19 en Canal 1 (status 176)
    // Deck B Fader: CC 19 en Canal 2 (status 177)
    if (status === 176 && data1 === 19) {
        const engine = ensureAudioEngine();
        if (engine && engine.deck('A')) engine.deck('A').setFader(data2 / 127);
        else if (localPlayerA) localPlayerA.volume = data2 / 127;
        updateDeckVolumes();
        return;
    }
    if (status === 177 && data1 === 19) {
        const engine = ensureAudioEngine();
        if (engine && engine.deck('B')) engine.deck('B').setFader(data2 / 127);
        else if (localPlayerB) localPlayerB.volume = data2 / 127;
        updateDeckVolumes();
        return;
    }

    // 4. PERILLA DE BROWSE (Rotativa para seleccionar temas en el setlist)
    // Girar la perilla de Browse manda CC 64 en Canal 1 (status 176).
    if (status === 176 && data1 === 64) {
        const isRight = data2 > 64 || data2 === 1;
        const allItems = document.querySelectorAll(".track-item");
        if (allItems.length > 0) {
            // Deseleccionar anterior visual
            const oldSel = document.querySelector(".track-item.midi-selected");
            if (oldSel) oldSel.classList.remove("midi-selected");

            if (isRight) {
                midiSelectedTrackIndex = (midiSelectedTrackIndex + 1) % allItems.length;
            } else {
                midiSelectedTrackIndex = (midiSelectedTrackIndex - 1 + allItems.length) % allItems.length;
            }

            // Seleccionar nuevo de forma visual
            const newSel = document.querySelector(`.track-item[data-index="${midiSelectedTrackIndex}"]`);
            if (newSel) {
                newSel.classList.add("midi-selected");
                newSel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        }
        return;
    }

    // 5. PULSAR LA PERILLA DE BROWSE (Enter para cargar la canción)
    // Pulsar el botón Browse suele mandar Nota 65 en Canal 1 (status 144)
    if (status === 144 && data1 === 65 && data2 > 0) {
        loadTrack(midiSelectedTrackIndex);
        // Quitar selección visual temporal
        const oldSel = document.querySelector(".track-item.midi-selected");
        if (oldSel) oldSel.classList.remove("midi-selected");
        return;
    }

    // 6. BOTÓN DE SYNC (Modo Auto-Mix en el sistema)
    // Botón SYNC suele mandar Nota 23 en Canal 1 (status 144) o Canal 2 (status 145)
    if ((status === 144 || status === 145) && data1 === 23 && data2 > 0) {
        isAutoMixEnabled = !isAutoMixEnabled;
        const btnAutomix = document.getElementById("btn-automix-toggle");
        if (btnAutomix) btnAutomix.classList.toggle("active", isAutoMixEnabled);
        document.getElementById("automix-badge").style.display = isAutoMixEnabled ? "block" : "none";
        return;
    }
}

// Updates the dynamic accumulated track timeline based on real cropped track durations
function updateShowFlowStatus(message = '') {
    const timeEl = document.getElementById("show-flow-time");
    if (!timeEl) return;
    
    // 1. Show dynamic temporary action messages on global status bar
    if (message) {
        const globalStatusEl = document.getElementById("status-text");
        if (globalStatusEl) {
            globalStatusEl.textContent = message.toUpperCase();
            
            if (window.showFlowTimeout) clearTimeout(window.showFlowTimeout);
            window.showFlowTimeout = setTimeout(() => {
                if (globalStatusEl) {
                    globalStatusEl.textContent = isPlaying ? "REPRODUCIENDO" : "DECK LISTO";
                }
            }, 4000);
        }
    }
    
    // 2. Accumulated timeline calculation using real active bars durations (cropped times)
    let elapsedShowSeconds = 0;
    for (let i = 0; i < activeTrackIndex; i++) {
        const track = setlist[i];
        const bpm = track.bpm || 120;
        const entry = track.entryBar || 1;
        const exit = track.exitBar || 64;
        const activeBars = Math.max(0, exit - entry);
        const secondsPerBar = 240 / bpm;
        elapsedShowSeconds += activeBars * secondsPerBar;
    }
    
    // Add current playback elapsed time relative to active region
    const currentTrack = setlist[activeTrackIndex];
    if (currentTrack) {
        const bpm = currentTrack.bpm || 120;
        const entry = currentTrack.entryBar || 1;
        const exit = currentTrack.exitBar || 64;
        const activeBars = Math.max(0, exit - entry);
        const secondsPerBar = 240 / bpm;
        const entryTime = (entry - 1) * secondsPerBar;
        
        const currentTrackElapsed = Math.min(activeBars * secondsPerBar, Math.max(0, currentTime - entryTime));
        elapsedShowSeconds += currentTrackElapsed;
    }
    
    // Sum total duration of all tracks based on entry/exit bars and BPM
    let totalShowSeconds = 0;
    setlist.forEach(track => {
        const bpm = track.bpm || 120;
        const entry = track.entryBar || 1;
        const exit = track.exitBar || 64;
        const activeBars = Math.max(0, exit - entry);
        const secondsPerBar = 240 / bpm;
        totalShowSeconds += activeBars * secondsPerBar;
    });
    
    // Add accumulated loop seconds to both elapsed and total show duration
    elapsedShowSeconds += accumulatedLoopSeconds;
    totalShowSeconds += accumulatedLoopSeconds;
    
    timeEl.textContent = `${formatDurationHMS(Math.round(elapsedShowSeconds))} / ${formatDurationHMS(Math.round(totalShowSeconds))}`;

    // Update Visual Timeline
    const fillEl = document.getElementById("show-timeline-fill");
    const handleEl = document.getElementById("show-timeline-handle");
    const markerEl = document.getElementById("show-timeline-explosion-marker");

    const percentage = totalShowSeconds > 0 ? (elapsedShowSeconds / totalShowSeconds) * 100 : 0;
    if (fillEl) fillEl.style.width = `${Math.min(100, Math.max(0, percentage))}%`;
    if (handleEl) handleEl.style.left = `${Math.min(100, Math.max(0, percentage))}%`;

    // Climax track is Martin Garrix - Animals
    const animalsIndex = setlist.findIndex(t => t.title.toLowerCase().includes("animals") || t.id.toLowerCase().includes("animals"));
    if (animalsIndex !== -1 && markerEl) {
        markerEl.style.display = "block";
        let secondsUntilAnimals = 0;
        for (let i = 0; i < animalsIndex; i++) {
            const track = setlist[i];
            const bpm = track.bpm || 120;
            const entry = track.entryBar || 1;
            const exit = track.exitBar || 64;
            const activeBars = Math.max(0, exit - entry);
            const secondsPerBar = 240 / bpm;
            secondsUntilAnimals += activeBars * secondsPerBar;
        }
        // Include loop offsets that occurred prior to the climax
        secondsUntilAnimals += accumulatedLoopSecondsBeforeClimax;

        const markerPercentage = totalShowSeconds > 0 ? (secondsUntilAnimals / totalShowSeconds) * 100 : 50;
        markerEl.style.left = `${Math.min(100, Math.max(0, markerPercentage))}%`;
    } else if (markerEl) {
        markerEl.style.display = "none";
    }
}

// Converts MM:SS or H:MM:SS format to seconds
function parseDurationToSeconds(durStr) {
    if (typeof durStr === 'number') return durStr;
    const parts = durStr.split(':').map(Number);
    if (parts.length === 3) {
        return parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else if (parts.length === 2) {
        return parts[0] * 60 + parts[1];
    }
    return 210; // 3:30 fallback
}

// Formats seconds into HH:MM:SS
function formatDurationHMS(totalSec) {
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// Helper to determine if a track acts as a Cimiento (base/improvisation track)
function isCimiento(track) {
    if (!track) return false;
    const l = (track.layer || "").toLowerCase();
    const t = (track.title || "").toLowerCase();
    return l === "cimiento" || t.includes("parties");
}

// Evaluation loss function for the live setlist reordering solver
function calculateLoss(seq, targetAnimalsIdx) {
    let cimientoViolations = 0;
    let bpmViolations = 0;
    
    const prevTrack = setlist[activeTrackIndex];
    if (prevTrack && seq.length > 0) {
        if (isCimiento(prevTrack) && isCimiento(seq[0])) {
            cimientoViolations++;
        }
        if (Math.abs(seq[0].bpm - prevTrack.bpm) > 3) {
            bpmViolations++;
        }
    }
    
    for (let i = 1; i < seq.length; i++) {
        if (isCimiento(seq[i-1]) && isCimiento(seq[i])) {
            cimientoViolations++;
        }
        if (Math.abs(seq[i].bpm - seq[i-1].bpm) > 3) {
            bpmViolations++;
        }
    }
    
    const lastTrack = setlist[setlist.length - 1];
    if (lastTrack && seq.length > 0) {
        if (isCimiento(seq[seq.length-1]) && isCimiento(lastTrack)) {
            cimientoViolations++;
        }
        if (Math.abs(lastTrack.bpm - seq[seq.length-1].bpm) > 3) {
            bpmViolations++;
        }
    }
    
    // Find Animals index in proposed seq
    const localAnimalsIdx = seq.findIndex(t => t.title.toLowerCase().includes("animals") || t.id.toLowerCase().includes("animals"));
    const actualAnimalsIdx = activeTrackIndex + 1 + localAnimalsIdx;
    
    const distLoss = Math.pow(actualAnimalsIdx - targetAnimalsIdx, 2);
    
    let displacementLoss = 0;
    for (let i = 0; i < seq.length; i++) {
        displacementLoss += Math.pow((seq[i].originalIndex || 0) - (activeTrackIndex + 1 + i), 2) * 0.01;
    }
    
    return cimientoViolations * 1000000 + bpmViolations * 1000000 + distLoss * 1000 + displacementLoss;
}

// Runs simulated annealing solver over remaining tracks to position the climax close to target index
function runJsSolver(targetAnimalsIdx) {
    const startIdx = activeTrackIndex + 1;
    const endIdx = setlist.length - 2;
    if (startIdx >= endIdx) return null;
    
    let pool = setlist.slice(startIdx, endIdx + 1);
    let currentSeq = [...pool];
    let currentLoss = calculateLoss(currentSeq, targetAnimalsIdx);
    
    let bestSeq = [...currentSeq];
    let bestLoss = currentLoss;
    
    let temp = 100.0;
    const coolingRate = 0.995;
    const minTemp = 0.1;
    const maxIterations = 3000;
    let iteration = 0;
    
    while (temp > minTemp && iteration < maxIterations) {
        iteration++;
        
        const idx1 = Math.floor(Math.random() * pool.length);
        let idx2 = Math.floor(Math.random() * pool.length);
        while (idx1 === idx2 && pool.length > 1) {
            idx2 = Math.floor(Math.random() * pool.length);
        }
        
        let newSeq = [...currentSeq];
        const tmp = newSeq[idx1];
        newSeq[idx1] = newSeq[idx2];
        newSeq[idx2] = tmp;
        
        const newLoss = calculateLoss(newSeq, targetAnimalsIdx);
        const diff = newLoss - currentLoss;
        let accept = false;
        if (diff < 0) {
            accept = true;
        } else {
            accept = Math.random() < Math.exp(-diff / temp);
        }
        
        if (accept) {
            currentSeq = newSeq;
            currentLoss = newLoss;
            
            if (currentLoss < bestLoss) {
                bestSeq = [...currentSeq];
                bestLoss = currentLoss;
            }
        }
        
        temp *= coolingRate;
    }
    
    // Valid configuration if there are 0 violations (loss < 1000000)
    if (bestLoss < 1000000) {
        return {
            seq: bestSeq,
            loss: bestLoss
        };
    }
    
    return null;
}

// Reorganizes show blocks in real-time based on energy demand using simulated annealing
function reorganizeShowBlocks(direction) {
    const animalsIndex = setlist.findIndex(t => t.title.toLowerCase().includes("animals") || t.id.toLowerCase().includes("animals"));
    if (animalsIndex === -1) {
        updateShowFlowStatus("NO SE ENCONTRÓ EL TEMA CLÍMAX");
        return;
    }
    
    const stepSize = 2;
    let targetIdx = direction === 'advance' ? animalsIndex - stepSize : animalsIndex + stepSize;
    
    const minTarget = activeTrackIndex + 1;
    const maxTarget = setlist.length - 2;
    
    if (direction === 'advance' && targetIdx < minTarget) {
        updateShowFlowStatus("YA EN EL CLÍMAX DEL SET");
        return;
    }
    if (direction === 'delay' && targetIdx > maxTarget) {
        updateShowFlowStatus("ENERGÍA MÍNIMA ALCANZADA");
        return;
    }
    
    targetIdx = Math.max(minTarget, Math.min(maxTarget, targetIdx));
    
    let solvedResult = null;
    let finalTargetIdx = targetIdx;
    
    const searchDirection = direction === 'advance' ? -1 : 1;
    
    // Attempt targetIndex first, then search offsets in the movement direction
    for (let offset = 0; offset <= 5; offset++) {
        const currentTarget = targetIdx + offset * searchDirection;
        if (currentTarget < minTarget || currentTarget > maxTarget) continue;
        
        solvedResult = runJsSolver(currentTarget);
        if (solvedResult) {
            finalTargetIdx = currentTarget;
            break;
        }
    }
    
    if (solvedResult) {
        const startIdx = activeTrackIndex + 1;
        const endIdx = setlist.length - 2;
        
        for (let i = 0; i < solvedResult.seq.length; i++) {
            setlist[startIdx + i] = solvedResult.seq[i];
        }
        
        renderSetlist();
        
        refreshIdleDeck();
        const newAnimalsIdx = setlist.findIndex(t => t.title.toLowerCase().includes("animals") || t.id.toLowerCase().includes("animals"));
        const message = direction === 'advance' 
            ? `EXPLOSIÓN ADELANTADA AL TEMA ${newAnimalsIdx + 1}` 
            : `EXPLOSIÓN RETRASADA AL TEMA ${newAnimalsIdx + 1}`;
        
        updateShowFlowStatus(message);
    } else {
        updateShowFlowStatus("TRANSICIÓN BLOQUEADA POR RESTRICCIONES DE BPM / CIMIENTO");
    }
}

// Draws a lightweight glowing conceptual dancing hologram responsive to BPM & Beat Pulse
function drawDancingHologram(ctx, canvas, color, now, beatPulse, bpm) {
    const DANCE_STEPS = [
        {
            name: "SHUFFLE / CUTTING SHAPES",
            tip: "Talón-punta alternado rápido. ¡Ideal para Tech House!",
            animation: "shuffle"
        },
        {
            name: "RUNNING MAN",
            tip: "Sube rodilla y desliza el pie de apoyo atrás. ¡Rítmico!",
            animation: "running_man"
        },
        {
            name: "DISCO POINT",
            tip: "Apunta al cielo en diagonal alternando compases.",
            animation: "disco_point"
        },
        {
            name: "HEAD BOB & FIST PUMP",
            tip: "Lleva el ritmo con la cabeza y eleva el puño arriba.",
            animation: "fist_pump"
        },
        {
            name: "VOGUE STRIKE",
            tip: "Posa rígido en ángulos rectos rodeando tu cara.",
            animation: "vogue"
        },
        {
            name: "STEP-TOUCH LATERAL",
            tip: "Paso lateral y toque con punta. Mantén el rebote.",
            animation: "step_touch"
        }
    ];

    const isVJMode = canvas.height > 250;
    // Slight CRT/VHS Glitch displacement on beat
    const glitchOffset = (isVJMode && beatPulse > 0.55) ? (Math.random() - 0.5) * 7 * beatPulse : 0;
    // Position dancer exactly in the center for VJ Mode, otherwise offset to the right
    const centerX = (isVJMode ? (canvas.width / 2) : (canvas.width - 85)) + glitchOffset;
    const centerY = canvas.height / 2 + 5;
    
    // Scale factor based on canvas height and beat pulse (much larger dancer!)
    const scale = (canvas.height / 82) * (1 + beatPulse * 0.10);
    const danceSpeed = (bpm / 120) * 0.004; // Synchronized to actual song tempo!
    const t = now * danceSpeed;

    // Determine current active dance step (changes every 24 seconds to repeat each step twice as requested)
    const stepIndex = Math.floor(now / 24000) % DANCE_STEPS.length;
    const step = DANCE_STEPS[stepIndex];

    // Default Joint positions
    let bob = Math.sin(t * 2.5) * 5 * scale;
    let hipsX = centerX;
    let hipsY = centerY + 12 * scale + bob;

    let spineX = centerX + Math.cos(t) * 4 * scale;
    let spineY = hipsY - 22 * scale;

    let headX = spineX + Math.sin(t * 1.5) * 2 * scale;
    let headY = spineY - 14 * scale;
    let headRadius = 7.5 * scale;

    // Shoulders
    let shL_X = spineX - 11 * scale;
    let shR_X = spineX + 11 * scale;
    let shY = spineY - 2 * scale;

    // Arm Joints
    let elbowL_X, elbowL_Y, handL_X, handL_Y;
    let elbowR_X, elbowR_Y, handR_X, handR_Y;

    // Leg Joints
    let kneeL_X, kneeL_Y, footL_X, footL_Y;
    let kneeR_X, kneeR_Y, footR_X, footR_Y;

    // Core Animation branches based on step
    if (step.animation === "shuffle") {
        // Fast bobbing
        bob = Math.sin(t * 5) * 6 * scale;
        hipsY = centerY + 12 * scale + bob;
        spineX = centerX + Math.cos(t * 2) * 2 * scale;
        spineY = hipsY - 22 * scale;
        headX = spineX + Math.sin(t * 3) * 1 * scale;
        headY = spineY - 14 * scale;

        shL_X = spineX - 11 * scale;
        shR_X = spineX + 11 * scale;
        shY = spineY - 2 * scale;

        // Hands low and pumping slightly at hips
        elbowL_X = shL_X - 6 * scale;
        elbowL_Y = shY + 12 * scale + Math.sin(t * 5) * 2 * scale;
        handL_X = shL_X - 4 * scale;
        handL_Y = hipsY + Math.cos(t * 5) * 3 * scale;

        elbowR_X = shR_X + 6 * scale;
        elbowR_Y = shY + 12 * scale - Math.sin(t * 5) * 2 * scale;
        handR_X = shR_X + 4 * scale;
        handR_Y = hipsY - Math.cos(t * 5) * 3 * scale;

        // Feet moving fast back and forth (X) and stomping (Y)
        const stompL = Math.max(0, Math.sin(t * 5));
        kneeL_X = hipsX - 9 * scale + Math.sin(t * 5) * 6 * scale;
        kneeL_Y = hipsY + 13 * scale - stompL * 5 * scale;
        footL_X = hipsX - 12 * scale + Math.sin(t * 5) * 9 * scale;
        footL_Y = hipsY + 26 * scale - stompL * 4 * scale;

        const stompR = Math.max(0, -Math.sin(t * 5));
        kneeR_X = hipsX + 9 * scale - Math.sin(t * 5) * 6 * scale;
        kneeR_Y = hipsY + 13 * scale - stompR * 5 * scale;
        footR_X = hipsX + 12 * scale - Math.sin(t * 5) * 9 * scale;
        footR_Y = hipsY + 26 * scale - stompR * 4 * scale;

    } else if (step.animation === "running_man") {
        // High bobbing up and down
        bob = Math.abs(Math.sin(t * 3.5)) * 7 * scale;
        hipsY = centerY + 15 * scale - bob;
        spineX = centerX + Math.sin(t * 3.5) * 2 * scale;
        spineY = hipsY - 22 * scale;
        headX = spineX;
        headY = spineY - 14 * scale;

        shL_X = spineX - 11 * scale;
        shR_X = spineX + 11 * scale;
        shY = spineY - 2 * scale;

        // Left knee lifts very high
        const liftL = Math.max(0, Math.sin(t * 3.5));
        kneeL_X = hipsX - 7 * scale + Math.cos(t * 3.5) * 3 * scale;
        kneeL_Y = hipsY + 13 * scale - liftL * 12 * scale;
        footL_X = hipsX - 10 * scale + Math.cos(t * 3.5) * 5 * scale;
        footL_Y = hipsY + 26 * scale - liftL * 14 * scale;

        // Right knee lifts very high
        const liftR = Math.max(0, -Math.sin(t * 3.5));
        kneeR_X = hipsX + 7 * scale - Math.cos(t * 3.5) * 3 * scale;
        kneeR_Y = hipsY + 13 * scale - liftR * 12 * scale;
        footR_X = hipsX + 10 * scale - Math.cos(t * 3.5) * 5 * scale;
        footR_Y = hipsY + 26 * scale - liftR * 14 * scale;

        // Arms pump forward and backward
        elbowL_X = shL_X - 4 * scale + Math.sin(t * 3.5) * 7 * scale;
        elbowL_Y = shY + 8 * scale + Math.cos(t * 3.5) * 4 * scale;
        handL_X = elbowL_X - 3 * scale + Math.sin(t * 3.5) * 8 * scale;
        handL_Y = elbowL_Y + 10 * scale;

        elbowR_X = shR_X + 4 * scale - Math.sin(t * 3.5) * 7 * scale;
        elbowR_Y = shY + 8 * scale - Math.cos(t * 3.5) * 4 * scale;
        handR_X = elbowR_X + 3 * scale - Math.sin(t * 3.5) * 8 * scale;
        handR_Y = elbowR_Y + 10 * scale;

    } else if (step.animation === "disco_point") {
        // Funky swaying hips
        bob = Math.sin(t * 2) * 3 * scale;
        hipsX = centerX + Math.cos(t * 2) * 5 * scale;
        hipsY = centerY + 12 * scale + bob;
        spineX = centerX - Math.cos(t * 2) * 3 * scale;
        spineY = hipsY - 22 * scale;
        headX = spineX + Math.sin(t * 2) * 2 * scale;
        headY = spineY - 14 * scale;

        shL_X = spineX - 11 * scale;
        shR_X = spineX + 11 * scale;
        shY = spineY - 2 * scale;

        // Alternate pointing side every beat/loop cycle
        const pointRight = Math.floor(t / 2) % 2 === 0;

        if (pointRight) {
            // Right arm points diagonally high right
            elbowR_X = shR_X + 10 * scale;
            elbowR_Y = shY - 8 * scale;
            handR_X = shR_X + 22 * scale;
            handR_Y = shY - 20 * scale;
            
            // Left arm points diagonally low left
            elbowL_X = shL_X - 6 * scale;
            elbowL_Y = shY + 12 * scale;
            handL_X = shL_X - 14 * scale;
            handL_Y = shY + 22 * scale;
        } else {
            // Left arm points diagonally high left
            elbowL_X = shL_X - 10 * scale;
            elbowL_Y = shY - 8 * scale;
            handL_X = shL_X - 22 * scale;
            handL_Y = shY - 20 * scale;
            
            // Right arm points diagonally low right
            elbowR_X = shR_X + 6 * scale;
            elbowR_Y = shY + 12 * scale;
            handR_X = shR_X + 14 * scale;
            handR_Y = shY + 22 * scale;
        }

        // Standard grooving legs
        kneeL_X = hipsX - 9 * scale + Math.cos(t * 2) * 2 * scale;
        kneeL_Y = hipsY + 13 * scale;
        footL_X = hipsX - 12 * scale;
        footL_Y = hipsY + 26 * scale;

        kneeR_X = hipsX + 9 * scale - Math.cos(t * 2) * 2 * scale;
        kneeR_Y = hipsY + 13 * scale;
        footR_X = hipsX + 12 * scale;
        footR_Y = hipsY + 26 * scale;

    } else if (step.animation === "fist_pump") {
        // High beat bobbing
        bob = Math.abs(Math.sin(t * 3)) * 6 * scale;
        hipsY = centerY + 14 * scale - bob;
        spineX = centerX;
        spineY = hipsY - 22 * scale;
        headX = spineX;
        headY = spineY - 14 * scale;

        shL_X = spineX - 11 * scale;
        shR_X = spineX + 11 * scale;
        shY = spineY - 2 * scale;

        // Left arm resting on hips
        elbowL_X = shL_X - 7 * scale;
        elbowL_Y = shY + 10 * scale;
        handL_X = hipsX - 8 * scale;
        handL_Y = hipsY;

        // Right arm pumping high in the air
        const pump = Math.abs(Math.sin(t * 4));
        elbowR_X = shR_X + 5 * scale;
        elbowR_Y = shY - 12 * scale - pump * 4 * scale;
        handR_X = shR_X + 8 * scale + Math.cos(t * 4) * 2 * scale;
        handR_Y = shY - 24 * scale - pump * 12 * scale; // Pump up!

        // Standard leg bounce
        kneeL_X = hipsX - 8 * scale;
        kneeL_Y = hipsY + 13 * scale;
        footL_X = hipsX - 12 * scale;
        footL_Y = hipsY + 26 * scale;

        kneeR_X = hipsX + 8 * scale;
        kneeR_Y = hipsY + 13 * scale;
        footR_X = hipsX + 12 * scale;
        footR_Y = hipsY + 26 * scale;

    } else if (step.animation === "vogue") {
        // Poses are rigid and frozen based on time steps (step changes every 1.5s)
        const poseIndex = Math.floor(t * 0.7) % 4;
        
        // Solid body positioning
        hipsX = centerX + (poseIndex % 2 === 0 ? 3 * scale : -3 * scale);
        hipsY = centerY + 12 * scale;
        spineX = centerX;
        spineY = hipsY - 22 * scale;
        headX = spineX;
        headY = spineY - 14 * scale;

        shL_X = spineX - 11 * scale;
        shR_X = spineX + 11 * scale;
        shY = spineY - 2 * scale;

        // Poses for arms
        if (poseIndex === 0) {
            // Hands framing face
            elbowL_X = shL_X - 4 * scale; elbowL_Y = shY - 6 * scale;
            handL_X = headX - 8 * scale; handL_Y = headY;
            elbowR_X = shR_X + 4 * scale; elbowR_Y = shY - 6 * scale;
            handR_X = headX + 8 * scale; handR_Y = headY;
        } else if (poseIndex === 1) {
            // One hand high diagonal, other low diagonal
            elbowL_X = shL_X - 10 * scale; elbowL_Y = shY - 10 * scale;
            handL_X = shL_X - 20 * scale; handL_Y = shY - 18 * scale;
            elbowR_X = shR_X + 8 * scale; elbowR_Y = shY + 8 * scale;
            handR_X = shR_X + 16 * scale; handR_Y = shY + 16 * scale;
        } else if (poseIndex === 2) {
            // Crossed arms at chest
            elbowL_X = shL_X - 2 * scale; elbowL_Y = shY + 10 * scale;
            handL_X = shR_X - 4 * scale; handL_Y = shY + 6 * scale;
            elbowR_X = shR_X + 2 * scale; elbowR_Y = shY + 10 * scale;
            handR_X = shL_X + 4 * scale; handR_Y = shY + 6 * scale;
        } else {
            // Hands pointing to the side and head
            elbowL_X = shL_X - 8 * scale; elbowL_Y = shY - 4 * scale;
            handL_X = headX; handL_Y = headY - 10 * scale;
            elbowR_X = shR_X + 12 * scale; elbowR_Y = shY;
            handR_X = shR_X + 24 * scale; handR_Y = shY;
        }

        // Frozen rigid legs
        kneeL_X = hipsX - 9 * scale; kneeL_Y = hipsY + 13 * scale;
        footL_X = hipsX - 14 * scale; footL_Y = hipsY + 26 * scale;
        kneeR_X = hipsX + 7 * scale; kneeR_Y = hipsY + 13 * scale;
        footR_X = hipsX + 10 * scale; footR_Y = hipsY + 26 * scale;

    } else { // step_touch
        // Smooth side swaying
        const sway = Math.sin(t * 1.5) * 8 * scale;
        hipsX = centerX + sway;
        hipsY = centerY + 12 * scale + Math.abs(Math.cos(t * 1.5)) * 3 * scale;
        
        spineX = centerX + sway * 0.7;
        spineY = hipsY - 22 * scale;
        headX = spineX + sway * 0.2;
        headY = spineY - 14 * scale;

        shL_X = spineX - 11 * scale;
        shR_X = spineX + 11 * scale;
        shY = spineY - 2 * scale;

        // Arms waving smoothly at chest level
        elbowL_X = shL_X - 5 * scale + Math.sin(t * 2) * 3 * scale;
        elbowL_Y = shY + 8 * scale;
        handL_X = spineX - 6 * scale + Math.sin(t * 2) * 4 * scale;
        handL_Y = shY + 10 * scale;

        elbowR_X = shR_X + 5 * scale - Math.sin(t * 2) * 3 * scale;
        elbowR_Y = shY + 8 * scale;
        handR_X = spineX + 6 * scale - Math.sin(t * 2) * 4 * scale;
        handR_Y = shY + 10 * scale;

        // Swaying legs
        kneeL_X = hipsX - 8 * scale;
        kneeL_Y = hipsY + 13 * scale;
        footL_X = centerX - 10 * scale + sway * 0.5;
        footL_Y = hipsY + 26 * scale;

        kneeR_X = hipsX + 8 * scale;
        kneeR_Y = hipsY + 13 * scale;
        footR_X = centerX + 10 * scale + sway * 0.5;
        footR_Y = hipsY + 26 * scale;
    }

    // DRAW BACKGROUND VJ EFFECTS
    if (isVJMode) {
        // 1. Starfield warp effect
        if (!window.vjStars) {
            window.vjStars = [];
            for (let i = 0; i < 80; i++) {
                window.vjStars.push({
                    x: (Math.random() - 0.5) * canvas.width * 2,
                    y: (Math.random() - 0.5) * canvas.height * 2,
                    z: Math.random() * canvas.width,
                    color: Math.random() > 0.4 ? color : '255, 255, 255'
                });
            }
        }

        ctx.save();
        const speed = (1.5 + beatPulse * 8.5) * (bpm / 120);
        for (let star of window.vjStars) {
            star.z -= speed;
            if (star.z <= 0) {
                star.x = (Math.random() - 0.5) * canvas.width * 2;
                star.y = (Math.random() - 0.5) * canvas.height * 2;
                star.z = canvas.width;
            }
            const k = 160 / star.z;
            const px = star.x * k + centerX;
            const py = star.y * k + centerY;
            
            if (px >= 0 && px <= canvas.width && py >= 0 && py <= canvas.height) {
                const size = (1 - star.z / canvas.width) * 3.5 * (1 + beatPulse * 0.3) + 0.5;
                const starColor = star.color === '255, 255, 255' ? '255, 255, 255' : color;
                ctx.fillStyle = `rgba(${starColor}, ${0.08 + (1 - star.z / canvas.width) * 0.75})`;
                ctx.beginPath();
                ctx.arc(px, py, size, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.restore();

        // 2. Concentric Neon Octagonal Tunnel
        ctx.save();
        const ringCount = 8;
        const timeShift = (now * 0.0008) % 1;
        const baseAngle = now * 0.00015;
        for (let i = 0; i < ringCount; i++) {
            const progress = (i + timeShift) / ringCount;
            const radius = progress * Math.max(canvas.width, canvas.height) * 0.8;
            const alpha = (1 - progress) * (0.05 + beatPulse * 0.18);
            ctx.strokeStyle = `rgba(${color}, ${alpha})`;
            ctx.lineWidth = (1 + beatPulse * 4) * (1 - progress) + 0.8;
            ctx.shadowBlur = 10 + beatPulse * 15;
            ctx.shadowColor = `rgba(${color}, 0.8)`;
            
            ctx.beginPath();
            const sides = 8;
            for (let s = 0; s <= sides; s++) {
                const angle = baseAngle + (s * Math.PI * 2) / sides;
                const rx = centerX + Math.cos(angle) * radius;
                const ry = centerY + Math.sin(angle) * radius;
                if (s === 0) ctx.moveTo(rx, ry);
                else ctx.lineTo(rx, ry);
            }
            ctx.stroke();
        }
        ctx.restore();

        // 3. Perspective Grid Floor
        ctx.save();
        const gridY = centerY + 15 * scale;
        const gridH = canvas.height - gridY;
        ctx.strokeStyle = `rgba(${color}, ${0.07 + beatPulse * 0.13})`;
        ctx.lineWidth = 1;
        ctx.shadowBlur = 5;
        ctx.shadowColor = `rgba(${color}, 0.5)`;
        
        // Perspective lines
        const lineCount = 20;
        for (let i = 0; i <= lineCount; i++) {
            const xPercent = i / lineCount;
            const bottomX = (xPercent - 0.5) * canvas.width * 2.5 + centerX;
            ctx.beginPath();
            ctx.moveTo(centerX, gridY);
            ctx.lineTo(bottomX, canvas.height);
            ctx.stroke();
        }
        
        // Horizontal lines scrolling downwards
        const horizCount = 12;
        const gridSpeed = (now * 0.0015) % 1;
        for (let i = 0; i < horizCount; i++) {
            const progress = (i + gridSpeed) / horizCount;
            const y = gridY + Math.pow(progress, 2) * gridH;
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(canvas.width, y);
            ctx.stroke();
        }
        // 4. Backlight Radial Glow Aura (Foco de Luz Trasera Reactiva)
        ctx.save();
        const auraRadius = 165 * scale;
        const radialGradient = ctx.createRadialGradient(
            centerX, centerY - 10 * scale, 5 * scale,
            centerX, centerY - 10 * scale, auraRadius
        );
        radialGradient.addColorStop(0, `rgba(${color}, ${0.14 + beatPulse * 0.16})`);
        radialGradient.addColorStop(0.35, `rgba(${color}, ${0.03 + beatPulse * 0.04})`);
        radialGradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
        
        ctx.fillStyle = radialGradient;
        ctx.beginPath();
        ctx.arc(centerX, centerY - 10 * scale, auraRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // Save context to apply glow
    ctx.save();
    ctx.shadowBlur = 15 + beatPulse * 22;
    ctx.shadowColor = `rgba(${color}, 0.95)`;
    ctx.strokeStyle = `rgba(${color}, ${0.55 + beatPulse * 0.45})`;
    ctx.fillStyle = `rgba(${color}, ${0.15 + beatPulse * 0.25})`;
    ctx.lineWidth = 2.5 + beatPulse * 1.5;

    // Draw VJ mode floating particles
    if (isVJMode) {
        if (!window.hologramParticles) window.hologramParticles = [];
        
        // Spawn particles
        if (window.hologramParticles.length < 60 && Math.random() < 0.25) {
            const angle = Math.random() * Math.PI * 2;
            const r = Math.random();
            const px = centerX + Math.cos(angle) * 35 * scale * r;
            const py = (hipsY + 28 * scale) + Math.sin(angle) * 9 * scale * r;
            
            window.hologramParticles.push({
                x: px,
                y: py,
                vx: (Math.random() - 0.5) * 0.4 * scale,
                vy: -(Math.random() * 0.7 + 0.3) * scale,
                life: 1.0,
                decay: Math.random() * 0.012 + 0.006,
                size: Math.random() * 2 + 1
            });
        }
        
        // Draw & Update
        ctx.save();
        for (let p of window.hologramParticles) {
            p.x += p.vx;
            p.y += p.vy;
            p.life -= p.decay;
            
            ctx.shadowBlur = 8;
            ctx.shadowColor = `rgba(${color}, 0.95)`;
            ctx.fillStyle = `rgba(${color}, ${p.life * 0.75})`;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * scale * (0.4 + p.life * 0.6), 0, Math.PI * 2);
            ctx.fill();
        }
        window.hologramParticles = window.hologramParticles.filter(p => p.life > 0 && p.y > 0);
        ctx.restore();
    }

    // Draw grid base (floor hologram projection)
    ctx.beginPath();
    ctx.ellipse(centerX, hipsY + 28 * scale, 35 * scale * (1 + beatPulse * 0.1), 9 * scale, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(${color}, 0.05)`;
    ctx.fill();

    // Draw Diamond Head (Rotating Rhombus)
    const headAngle = now * 0.003; // Smooth rotation
    const r = headRadius * 1.35;
    const aspectX = 0.85;
    const aspectY = 1.15;
    
    // Draw outer diamond
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
        const angle = headAngle + (i * Math.PI) / 2;
        const vx = headX + Math.cos(angle) * r * aspectX;
        const vy = headY + Math.sin(angle) * r * aspectY;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = `rgba(${color}, ${0.15 + beatPulse * 0.25})`;
    ctx.fill();

    // Inner counter-rotating diamond for glitch cyber effect
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
        const angle = -headAngle * 1.6 + (i * Math.PI) / 2;
        const vx = headX + Math.cos(angle) * (r * 0.45) * aspectX;
        const vy = headY + Math.sin(angle) * (r * 0.45) * aspectY;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.strokeStyle = `rgba(${color}, ${0.45 + beatPulse * 0.35})`;
    ctx.stroke();

    // Draw Spine / Torso
    ctx.beginPath();
    ctx.moveTo(headX, headY + headRadius);
    ctx.lineTo(spineX, spineY);
    ctx.lineTo(hipsX, hipsY);
    ctx.stroke();

    // Draw Shoulders line
    ctx.beginPath();
    ctx.moveTo(shL_X, shY);
    ctx.lineTo(shR_X, shY);
    ctx.stroke();

    // Draw Left Arm
    ctx.beginPath();
    ctx.moveTo(shL_X, shY);
    ctx.lineTo(elbowL_X, elbowL_Y);
    ctx.lineTo(handL_X, handL_Y);
    ctx.stroke();

    // Draw Right Arm
    ctx.beginPath();
    ctx.moveTo(shR_X, shY);
    ctx.lineTo(elbowR_X, elbowR_Y);
    ctx.lineTo(handR_X, handR_Y);
    ctx.stroke();

    // Draw Left Leg
    ctx.beginPath();
    ctx.moveTo(hipsX - 5 * scale, hipsY);
    ctx.lineTo(kneeL_X, kneeL_Y);
    ctx.lineTo(footL_X, footL_Y);
    ctx.stroke();

    // Draw Right Leg
    ctx.beginPath();
    ctx.moveTo(hipsX + 5 * scale, hipsY);
    ctx.lineTo(kneeR_X, kneeR_Y);
    ctx.lineTo(footR_X, footR_Y);
    ctx.stroke();

    // Draw MoCap joint indicator circles (White glowing dots)
    const jointRadius = 3.2 * (1 + beatPulse * 0.15);
    const drawJoint = (x, y) => {
        ctx.beginPath();
        ctx.arc(x, y, jointRadius, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = `rgba(${color}, 0.95)`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
    };

    drawJoint(shL_X, shY);
    drawJoint(shR_X, shY);
    drawJoint(elbowL_X, elbowL_Y);
    drawJoint(elbowR_X, elbowR_Y);
    drawJoint(handL_X, handL_Y);
    drawJoint(handR_X, handR_Y);
    drawJoint(hipsX, hipsY);
    drawJoint(kneeL_X, kneeL_Y);
    drawJoint(kneeR_X, kneeR_Y);
    drawJoint(footL_X, footL_Y);
    drawJoint(footR_X, footR_Y);

    // Laser scan sweep line effect
    const scanPeriod = 4000;
    const scanProgress = (now % scanPeriod) / scanPeriod;
    const scanFactor = Math.sin(scanProgress * Math.PI);
    const minY = headY - 12 * scale;
    const maxY = hipsY + 28 * scale;
    const scanY = minY + (maxY - minY) * scanFactor;

    ctx.save();
    ctx.shadowBlur = 10;
    ctx.shadowColor = `rgba(${color}, 0.95)`;
    ctx.strokeStyle = `rgba(${color}, ${0.35 + beatPulse * 0.45})`;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(centerX - 35 * scale, scanY);
    ctx.lineTo(centerX + 35 * scale, scanY);
    ctx.stroke();

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(centerX - 25 * scale, scanY);
    ctx.lineTo(centerX + 25 * scale, scanY);
    ctx.stroke();
    ctx.restore();

    // Draw hologram data rings (concentric floating circles in background)
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${color}, ${0.1 + beatPulse * 0.2})`;
    ctx.beginPath();
    ctx.arc(centerX, headY - 18 * scale, 9 * scale * (1 - beatPulse * 0.15), 0, Math.PI * 2);
    ctx.arc(centerX, headY - 18 * scale, 17 * scale * (1 + beatPulse * 0.2), 0, Math.PI * 2);
    ctx.stroke();

    if (!isVJMode) {
        // Calculate layout bounds for HUD text
        const isWide = canvas.width > 550;
        const hudW = isWide ? Math.min(320, centerX - 55) : Math.min(180, canvas.width * 0.45);
        const hudH = 62;
        const hudX = 10;
        const hudY = 8;
        
        // Draw text inside HUD
        const titleSize = Math.max(11, Math.min(12.5, canvas.width * 0.035));
        const tipSize = Math.max(8.5, Math.min(9.5, canvas.width * 0.028));
        const timeSize = Math.max(12, Math.min(14.5, canvas.width * 0.040));

        ctx.fillStyle = "#ffffff";
        ctx.font = `bold ${titleSize}px 'Montserrat', sans-serif`;
        ctx.textAlign = "left";
        ctx.fillText(`PASO: ${step.name}`, hudX + 10, hudY + hudH * 0.28);
        
        // Dibujar el tiempo del tema en el HUD de forma cibernética y más grande en su propia fila
        const timeStr = `${formatTime(currentTime)} / ${formatTime(duration)}`;
        ctx.fillStyle = `rgba(${color}, 0.95)`;
        ctx.font = `bold ${timeSize}px 'JetBrains Mono', monospace`;
        ctx.fillText(`TIEMPO: ${timeStr}`, hudX + 10, hudY + hudH * 0.55);
        
        ctx.fillStyle = `rgba(${color}, 0.85)`;
        ctx.font = `${tipSize}px 'Montserrat', sans-serif`;
        ctx.textAlign = "left";
        ctx.fillText(step.tip, hudX + 10, hudY + hudH * 0.82);
    }

    ctx.restore();
}


// =============================================================================
// Integración con decks, biblioteca y MIDI (deck-ui.js, library-ui.js)
// =============================================================================

// Play/pausa de un deck puntual (el otro deck no se toca)
function setDeckPlaying(deckId, play) {
    ensureAudioEngine();
    if (deckId === activeDeck) {
        if (play === isPlaying) return;
        if (play) { togglePlayPause(); return; }
        isPlaying = false;
        cancelScheduledTransition();
        const playBtn = document.getElementById("btn-play-pause");
        playBtn.innerHTML = '<i class="fa-solid fa-play"></i> PLAY';
        playBtn.classList.remove("playing");
        const p = playerFor(deckId);
        if (p) p.pause();
        const yt = ytPlayerFor(deckId);
        if (yt && yt.pauseVideo && ytApiReady) yt.pauseVideo();
        if (trackingInterval) clearInterval(trackingInterval);
        document.getElementById("status-text").textContent = `DECK ${deckId} EN PAUSA`;
        return;
    }
    const p = playerFor(deckId);
    if (!p || !p.src) return;
    if (play) p.play().catch(err => console.warn('No se pudo reproducir:', err));
    else p.pause();
}

// El deck en espera pasa a ser el activo (mezcla manual: quedó sonando solo)
function promoteDeck(deckId) {
    if (deckId === activeDeck || isTransitioning || !setlist.length) return;
    const idx = setlist.indexOf(deckLoaded[deckId]);
    activeDeck = deckId;
    activeTrackIndex = idx >= 0 ? idx : (activeTrackIndex + 1) % setlist.length;
    isPlaying = true;
    const playBtn = document.getElementById("btn-play-pause");
    playBtn.innerHTML = '<i class="fa-solid fa-pause"></i> PAUSE';
    playBtn.classList.add("playing");
    document.getElementById("hud-deck-a").classList.toggle("active-deck", deckId === 'A');
    document.getElementById("hud-deck-b").classList.toggle("active-deck", deckId === 'B');
    startProgressTracking();
    loadTrack(activeTrackIndex);
    document.getElementById("status-text").textContent = `DECK ${deckId} ACTIVO`;
}

function formatClock(sec) {
    if (!sec) return "5:00";
    return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

function csvKeyFromLibrary(lib) {
    if (lib.key && lib.camelot) return `${lib.key} (${lib.camelot.replace('A', 'm').replace('B', 'd')})`;
    return lib.key || "Am (8m)";
}

// Convierte un tema de la biblioteca en un tema del setlist (mismo formato que el CSV)
function libraryToSetlistItem(lib) {
    const bpm = lib.bpm ? Math.round(lib.bpm * 100) / 100 : 124;
    const key = csvKeyFromLibrary(lib);
    const layer = lib.layer || "Textura";
    const entryBar = lib.entryBar || 1;
    const exitBar = lib.exitBar || 64;
    const lowerTitle = (lib.title || "").toLowerCase();
    let tabs = null;
    for (const k in BASS_TABS_DATABASE) {
        if (lowerTitle.includes(k)) { tabs = BASS_TABS_DATABASE[k]; break; }
    }
    if (!tabs) tabs = generateDynamicTabs(key, layer, entryBar, bpm);
    return {
        id: `lib-${lib.id}-${Math.random().toString(36).slice(2, 7)}`,
        title: lib.title || lib.filename || "Sin título",
        artist: lib.artist || "Artista Desconocido",
        bpm, layer, energy: lib.energy || 3, key, entryBar, exitBar,
        youtubeId: lib.youtubeId || null,
        libraryId: lib.id,
        duration: formatClock(lib.duration),
        durationSeconds: lib.duration || 300,
        intro: lib.notes || "Tema agregado desde la biblioteca.",
        tabs,
        originalIndex: setlist.length
    };
}

function refreshSetlistView() {
    const searchInput = document.getElementById("search-tracks-input");
    renderSetlist(searchInput ? searchInput.value : "");
    if (window.djLibrary) window.djLibrary.refresh();
}

// Coloca un tema en un deck: en el deck libre pasa a ser el próximo; en el activo (parado), el actual
function placeOnDeck(item, deckId, existingIndex) {
    if (isTransitioning) return { ok: false, msg: "Esperá a que termine la mezcla automática" };
    const idle = idleDeckId();
    const activePlayer = playerFor(activeDeck);
    const activeBusy = isPlaying || (activePlayer && !activePlayer.paused);
    const target = deckId || (activeBusy ? idle : activeDeck);
    const p = playerFor(target);
    if ((target === activeDeck && activeBusy) || (p && !p.paused && p.src)) {
        return { ok: false, msg: `El deck ${target} está sonando: cargalo en el otro deck` };
    }
    ensureAudioEngine();
    if (existingIndex !== undefined && existingIndex >= 0) {
        if (target === activeDeck) { loadTrack(existingIndex); return { ok: true, msg: `"${item.title}" en el deck ${target}` }; }
        setlist.splice(existingIndex, 1);
        if (existingIndex < activeTrackIndex) activeTrackIndex--;
    }
    if (target === activeDeck) {
        setlist.splice(activeTrackIndex, 0, item);
        refreshSetlistView();
        loadTrack(activeTrackIndex);
    } else {
        setlist.splice(activeTrackIndex + 1, 0, item);
        refreshSetlistView();
        refreshIdleDeck();
    }
    return { ok: true, msg: `"${item.title}" cargado en el deck ${target}` };
}

window.updateDeckVolumes = updateDeckVolumes;
window.djApp = {
    state: () => ({ activeDeck, isPlaying, isTransitioning, activeTrackIndex }),
    deckTrack: id => window.getDeckTrack(id),
    getSetlist: () => setlist,
    setDeckPlaying,
    promoteDeck,
    refreshSetlist: refreshSetlistView,
    loadLibraryTrack: (lib, deckId) => placeOnDeck(libraryToSetlistItem(lib), deckId),
    loadSetlistIndexTo: (index, deckId) => setlist[index] ? placeOnDeck(setlist[index], deckId, index) : { ok: false, msg: "Tema inexistente" },
    addToSetlist(lib, mode) {
        const item = libraryToSetlistItem(lib);
        if (mode === 'next' && setlist.length) {
            setlist.splice(activeTrackIndex + 1, 0, item);
            refreshSetlistView();
            refreshIdleDeck();
        } else {
            setlist.push(item);
            refreshSetlistView();
            if (setlist.length === 1) loadTrack(0);
        }
    },
    replaceSetlist(libTracks) {
        const items = libTracks.map(libraryToSetlistItem);
        items.forEach((it, i) => { it.originalIndex = i; });
        const current = setlist[activeTrackIndex];
        const playingNow = isPlaying && current;
        setlist = playingNow ? [current, ...items] : items;
        activeTrackIndex = 0;
        refreshSetlistView();
        if (playingNow) refreshIdleDeck(); else if (setlist.length) loadTrack(0);
    },
    // Reordena lo que queda después del tema actual (ids de los temas del setlist)
    reorderRemaining(ids) {
        const head = setlist.slice(0, activeTrackIndex + 1);
        const rest = setlist.slice(activeTrackIndex + 1);
        const byId = new Map(rest.map(t => [t.id, t]));
        const ordered = ids.map(id => byId.get(id)).filter(Boolean);
        const leftovers = rest.filter(t => !ordered.includes(t));
        setlist = head.concat(ordered, leftovers);
        refreshSetlistView();
        refreshIdleDeck();
    },
    applyAnalysisToSetlist() {
        let n = 0;
        setlist.forEach(item => {
            const libId = window.djDecks ? window.djDecks.libIdFor(item) : null;
            const lib = libId && window.djLibrary ? window.djLibrary.get(libId) : null;
            if (!lib || !lib.analyzed) return;
            item.bpm = Math.round(lib.bpm * 100) / 100;
            item.key = csvKeyFromLibrary(lib);
            item.libraryId = lib.id;
            n++;
        });
        refreshSetlistView();
        return n;
    },
    onLibraryLoaded() {
        // Con la biblioteca cargada, los decks ya pueden enlazar su análisis
        if (window.djDecks) ['A', 'B'].forEach(id => { const p = playerFor(id); if (p && p.src) window.djDecks.refresh(id); });
        refreshIdleDeck();
    }
};
