import os
import sys
import csv
from pydub import AudioSegment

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
    import glob
    import subprocess
    winget_path = os.path.expandvars(r"%LocalAppData%\Microsoft\WinGet\Packages")
    if os.path.exists(winget_path):
        matches = glob.glob(os.path.join(winget_path, "**/ffmpeg.exe"), recursive=True)
        if matches:
            ffmpeg_dir = os.path.dirname(matches[0])
            os.environ["PATH"] = ffmpeg_dir + os.pathsep + os.environ["PATH"]
            AudioSegment.converter = os.path.join(ffmpeg_dir, "ffmpeg.exe")
            AudioSegment.ffmpeg = os.path.join(ffmpeg_dir, "ffmpeg.exe")
            return True
            
    try:
        subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True)
        return True
    except:
        return False

def main():
    if not setup_ffmpeg():
        print("Error: FFmpeg not found en el PATH ni en WinGet.")
        return

    if len(sys.argv) > 1:
        output_path = sys.argv[1]
    else:
        output_path = os.path.expandvars(r"%USERPROFILE%\Desktop\DJ_Palooza_Tracks\DJ_Palooza_Mix_Completo.mp3")
    
    # Asegurar que el directorio de salida exista
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    
    with open("setlist.csv", "r", encoding="utf-8") as f:
        lines = f.read().splitlines()
        
    reader = csv.reader(lines)
    header = next(reader)
    
    final_mix = AudioSegment.empty()
    first_track = True
    
    print("[*] Iniciando motor Automix con Crossfades suaves (Pydub)...")
    
    for row in reader:
        if len(row) < 8 or not row[0].strip():
            continue
            
        title = row[0].strip()
        try:
            bpm = float(row[4].strip() or 120)
            entry_bar = float(row[6].strip() or 1)
            exit_bar = float(row[7].strip() or 64)
        except ValueError:
            continue
        
        youtube_id = None
        lower_title = title.lower()
        for key, val in YT_LOOKUP.items():
            if key in lower_title:
                youtube_id = val
                break
                
        if not youtube_id:
            continue
            
        m4a_path = f"audio/{youtube_id}.m4a"
        mp3_path = f"audio/{youtube_id}.mp3"
        
        input_file = None
        if os.path.exists(m4a_path):
            input_file = m4a_path
        elif os.path.exists(mp3_path):
            input_file = mp3_path
            
        if input_file:
            # Calcular ms
            inpoint_ms = max(0, (entry_bar - 1) * 4 * (60000.0 / bpm))
            outpoint_ms = (exit_bar - 1) * 4 * (60000.0 / bpm)
            
            # Crossfade de 4 tiempos (beats)
            crossfade_duration = int(4 * (60000.0 / bpm))
            
            try:
                print(f"[*] Cargando y procesando: {title} (IN: {int(inpoint_ms/1000)}s - OUT: {int(outpoint_ms/1000)}s)")
                # Forzar codec si no lo reconoce correctamente, pero pydub suele autodetectar usando ffmpeg
                track_segment = AudioSegment.from_file(input_file)[inpoint_ms:outpoint_ms]
                
                if first_track:
                    final_mix = track_segment
                    first_track = False
                else:
                    # Aplicar crossfade dinamico
                    cf = min(crossfade_duration, len(final_mix), len(track_segment))
                    if cf > 0:
                        final_mix = final_mix.append(track_segment, crossfade=cf)
                    else:
                        final_mix = final_mix + track_segment
            except Exception as e:
                print(f"[!] Error procesando {title}: {e}")
                
    print(f"[*] Exportando Mix Final de {len(final_mix) / 60000:.1f} minutos, por favor espera (puede tomar bastante tiempo)...")
    try:
        final_mix.export(output_path, format="mp3", bitrate="320k")
        print(f"[+] Mix guardado exitosamente en: {output_path}")
    except Exception as e:
        print(f"[!] Error al exportar: {e}")

if __name__ == "__main__":
    main()
