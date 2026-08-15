import os
import sys
import csv
import glob
import subprocess

# Mapeo estático copiado de download_tracks.py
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

def setup_ffmpeg():
    winget_path = os.path.expandvars(r"%LocalAppData%\Microsoft\WinGet\Packages")
    if os.path.exists(winget_path):
        matches = glob.glob(os.path.join(winget_path, "**/ffmpeg.exe"), recursive=True)
        if matches:
            ffmpeg_dir = os.path.dirname(matches[0])
            os.environ["PATH"] = ffmpeg_dir + os.pathsep + os.environ["PATH"]
            print(f"[+] FFmpeg detectado dinamicamente en: {ffmpeg_dir}")
            return True
            
    try:
        subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True)
        print("[+] FFmpeg ya esta disponible en el PATH.")
        return True
    except Exception:
        print("[-] ADVERTENCIA: No se encontro FFmpeg.")
        return False

def clean_filename(filename):
    keepcharacters = (' ','.','_','-')
    return "".join(c for c in filename if c.isalnum() or c in keepcharacters).rstrip()

def main():
    if not setup_ffmpeg():
        print("Error: FFmpeg is required for converting to mp3.")
        sys.exit(1)

    desktop_path = os.path.expandvars(r"%USERPROFILE%\Desktop\DJ_Palooza_Tracks")
    if not os.path.exists(desktop_path):
        os.makedirs(desktop_path)
    
    with open("setlist.csv", "r", encoding="utf-8") as f:
        lines = f.read().splitlines()
        
    reader = csv.reader(lines)
    header = next(reader)
    
    # Header format: Track,Artista,Tipo,E,BPM,Clave Armónica,Entrada,Salida,Notas
    
    count = 1
    for row in reader:
        if len(row) < 6 or not row[0].strip():
            continue
            
        title = row[0].strip()
        artist = row[1].strip() or "Unknown Artist"
        tipo = row[2].strip()
        bpm = row[4].strip()
        clave = row[5].strip()
        
        youtube_id = None
        lower_title = title.lower()
        for key, val in YT_LOOKUP.items():
            if key in lower_title:
                youtube_id = val
                break
                
        # The script might have downloaded them with ytsearch instead of youtube_id if it wasn't in YT_LOOKUP
        # Let's find the input file.
        input_file = None
        if youtube_id:
            m4a_path = f"audio/{youtube_id}.m4a"
            if os.path.exists(m4a_path):
                input_file = m4a_path
            elif os.path.exists(f"audio/{youtube_id}.mp3"):
                input_file = f"audio/{youtube_id}.mp3"
                
        if not input_file:
            # Fallback search by title (in case it downloaded with another id)
            print(f"[!] Archivo exacto no encontrado para {title}. Buscando cualquier .m4a que falte procesar...")
            # Si no hay ID exacto, buscar algun archivo descargado, pero esto es arriesgado, 
            # buscaremos si podemos correr el convert, mejor usar youtube_id o saltar.
            if not youtube_id:
                print(f"[-] No se encontró ID en la base de datos para: {title}")
                continue
        
        if input_file:
            # Format filename
            new_name = f"{count:02d} {title} - {artist} - {bpm} BPM - {tipo} - {clave}.mp3"
            new_name = clean_filename(new_name)
            output_file = os.path.join(desktop_path, new_name)
            
            print(f"[{count:02d}] Convirtiendo {title} -> {new_name}...")
            
            # Use ffmpeg to convert to 320k mp3
            cmd = ["ffmpeg", "-y", "-i", input_file, "-b:a", "320k", output_file]
            try:
                subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                print(f"    [OK] Guardado en el escritorio.")
            except Exception as e:
                print(f"    [!] Error al convertir: {e}")
        else:
            print(f"[-] Archivo local no encontrado para: {title} (ID esperado: {youtube_id})")
            
        count += 1

if __name__ == "__main__":
    main()
