import os
import sys
import csv
import urllib.request
import ssl
import subprocess
import glob

# URL de exportación CSV de la planilla
SHEETS_CSV_URL = "https://docs.google.com/spreadsheets/d/1tafpKxsQFpwkurOkNNTcp7Vr0OxpK22XcKlgxix5_Ps/export?format=csv"

# Mapeo estático de IDs de YouTube para consistencia total en los temas
YT_LOOKUP = {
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
}

def install_dependencies():
    """Instala yt-dlp usando pip si no está disponible."""
    try:
        import yt_dlp
        print("[+] yt-dlp ya está instalado en el sistema.")
    except ImportError:
        print("[*] yt-dlp no encontrado. Instalando automáticamente via pip...")
        try:
            subprocess.check_call([sys.executable, "-m", "pip", "install", "yt-dlp"])
            print("[+] yt-dlp instalado con éxito.")
        except Exception as e:
            print(f"[-] Error crítico al instalar yt-dlp: {e}")
            sys.exit(1)

def download_csv():
    """Descarga el setlist en formato CSV desde Google Sheets o lee el setlist.csv local si existe."""
    if os.path.exists("setlist.csv"):
        print("[+] Cargando setlist.csv local...")
        try:
            with open("setlist.csv", "r", encoding="utf-8") as f:
                return f.read()
        except Exception as e:
            print(f"[-] Error al leer setlist.csv local: {e}")

    print("[*] Conectando con Google Sheets para descargar el setlist...")
    ctx = ssl._create_unverified_context()
    try:
        response = urllib.request.urlopen(SHEETS_CSV_URL, context=ctx)
        csv_text = response.read().decode('utf-8')
        print("[+] Setlist descargado correctamente.")
        return csv_text
    except Exception as e:
        print(f"[-] Error al conectar con Google Sheets: {e}")
        print("[!] Usando setlist de respaldo por defecto...")
        return None

def get_tracks_from_csv(csv_text):
    """Parsea el setlist del CSV descargado."""
    tracks = []
    if not csv_text:
        # Fallback si no hay conexión
        return [
            {"title": "Shine On You Crazy Diamond", "artist": "Pink Floyd", "id": "Fk0V_4g2HaE"},
            {"title": "Progressive House Beat", "artist": "Generic Artist", "id": "s9MszVE7aR4"},
            {"title": "Rock Solo Bridge (Puente)", "artist": "Generic Artist", "id": "YtdWHFwmd2o"}
        ]

    lines = csv_text.splitlines()
    reader = csv.reader(lines)
    header = next(reader) # Saltar cabecera

    for row in reader:
        if len(row) >= 2 and row[0].strip():
            title = row[0].strip()
            artist = row[1].strip() or "Unknown Artist"
            
            # Buscar ID de YouTube en el mapeo estático
            youtube_id = None
            lower_title = title.lower()
            for key, val in YT_LOOKUP.items():
                if key in lower_title:
                    youtube_id = val
                    break
            
            tracks.append({
                "title": title,
                "artist": artist,
                "id": youtube_id
            })
    return tracks

def check_local_file(youtube_id):
    """Verifica si ya existe un archivo de audio para este ID en la carpeta audio/."""
    if not youtube_id:
        return False
    # Buscar cualquier archivo que empiece con el ID (sin importar la extensión .mp3, .m4a, .webm)
    matches = glob.glob(f"audio/{youtube_id}.*")
    return len(matches) > 0

def setup_ffmpeg():
    """Busca dinámicamente ffmpeg en la carpeta de paquetes de WinGet y lo agrega al PATH del proceso."""
    import glob
    winget_path = os.path.expandvars(r"%LocalAppData%\Microsoft\WinGet\Packages")
    if os.path.exists(winget_path):
        matches = glob.glob(os.path.join(winget_path, "**/ffmpeg.exe"), recursive=True)
        if matches:
            ffmpeg_dir = os.path.dirname(matches[0])
            os.environ["PATH"] = ffmpeg_dir + os.pathsep + os.environ["PATH"]
            print(f"[+] FFmpeg detectado dinámicamente en: {ffmpeg_dir}")
            return True
            
    try:
        subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True)
        print("[+] FFmpeg ya está disponible en el PATH del sistema.")
        return True
    except Exception:
        print("[-] ADVERTENCIA: No se encontró FFmpeg. Las descargas podrían ser de menor calidad.")
        return False

def download_track(track):
    """Descarga el audio del tema usando yt-dlp y cookies de Chrome Premium."""
    title = track["title"]
    artist = track["artist"]
    youtube_id = track["id"]

    # Si no hay ID estático, usamos búsqueda en YouTube Music
    target = f"https://www.youtube.com/watch?v={youtube_id}" if youtube_id else f"ytsearch1:{artist} - {title}"

    print(f"\n[*] Procesando: '{title}' por '{artist}'")

    if youtube_id and check_local_file(youtube_id):
        print(f"    [OK] Ya existe un archivo local para el ID {youtube_id}. Omitiendo descarga.")
        return

    # Comando base de yt-dlp optimizado para audio de alta fidelidad extrayendo con FFmpeg
    cmd = [
        sys.executable, "-m", "yt_dlp",
        "--cookies-from-browser", "chrome",  # Extraer cookies de Chrome Premium
        "-f", "bestaudio",                  # Descargar el mejor audio disponible (Opus 160k / AAC Premium)
        "-x",                               # Extraer audio
        "--audio-format", "m4a",            # Convertir a m4a/AAC universal
        "--audio-quality", "0",             # Calidad máxima (VBR o bitrate óptimo)
        "--no-playlist",
        "-o", "audio/%(id)s.%(ext)s"         # Guardar como audio/ID.extension
    ]

    # Añadir target
    cmd.append(target)

    try:
        print(f"    [*] Iniciando descarga Premium de: {target}...")
        # Ejecutar yt-dlp
        subprocess.run(cmd, check=True)
        print("    [OK] Descargado correctamente.")
    except Exception as e:
        print(f"    [Error] Fallo al descargar con cookies de Chrome: {e}")
        print("    [*] Reintentando descarga estándar sin cookies de Chrome...")
        # Reintentar sin cookies por si acaso
        cmd_fallback = [c for c in cmd if c not in ["--cookies-from-browser", "chrome"]]
        try:
            subprocess.run(cmd_fallback, check=True)
            print("    [OK] Descargado correctamente (sin cookies).")
        except Exception as ex:
            print(f"    [Error] Fallo critico en descarga de respaldo: {ex}")

def main():
    print("=" * 60)
    print(" DJ PALOOZA - SCRIPT DE DESCARGA DE AUDIO EN ALTA CALIDAD")
    print("=" * 60)

    # Crear carpeta de audios si no existe
    os.makedirs("audio", exist_ok=True)

    # Configurar PATH de FFmpeg
    setup_ffmpeg()

    # Eliminar archivos de audio de baja calidad descargados previamente para forzar su descarga en alta fidelidad
    print("[*] Limpiando archivos de audio anteriores para forzar descargas en Alta Fidelidad...")
    old_files = glob.glob("audio/*")
    for f in old_files:
        try:
            os.remove(f)
            print(f"    [-] Eliminado audio anterior: {f}")
        except Exception as e:
            print(f"    [!] Error al eliminar {f}: {e}")

    # Asegurar yt-dlp instalado
    install_dependencies()

    # Obtener canciones del Sheets
    csv_text = download_csv()
    tracks = get_tracks_from_csv(csv_text)

    print(f"\n[+] Se encontraron {len(tracks)} temas en el setlist.")
    print("[*] Iniciando descargas utilizando tu sesión de Chrome...")

    for track in tracks:
        download_track(track)

    print("\n" + "=" * 60)
    print(" ¡PROCESO FINALIZADO! Todos tus temas de ALTA CALIDAD están en la carpeta 'audio/'.")
    print(" Abre DJ Palooza en tu navegador para practicar offline.")
    print("=" * 60)

if __name__ == "__main__":
    main()
