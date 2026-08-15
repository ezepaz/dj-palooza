import os
import csv
import json
import numpy as np
import warnings
from automix_engine import YT_LOOKUP

warnings.filterwarnings("ignore")

try:
    import librosa
except ImportError:
    print("Error: librosa no esta instalado.")
    exit(1)

CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]
PITCHES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

maj_profile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
min_profile = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

def analyze_audio_direct(file_path):
    y, sr = librosa.load(file_path, sr=22050, duration=60)
    
    # BPM
    onset_env = librosa.onset.onset_strength(y=y, sr=sr)
    tempo, _ = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr)
    bpm = round(float(tempo[0] if isinstance(tempo, np.ndarray) else tempo))
    
    # Key
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
    chroma_vals = np.sum(chroma, axis=1)
    
    best_corr = -1
    best_key_name = ""
    best_camelot = ""
    
    for i in range(12):
        maj_shifted = np.roll(maj_profile, i)
        min_shifted = np.roll(min_profile, i)
        
        maj_corr = np.corrcoef(chroma_vals, maj_shifted)[0, 1]
        min_corr = np.corrcoef(chroma_vals, min_shifted)[0, 1]
        
        if maj_corr > best_corr:
            best_corr = maj_corr
            best_key_name = PITCHES[i]
            best_camelot = CAMELOT_MAJOR[i]
            
        if min_corr > best_corr:
            best_corr = min_corr
            best_key_name = PITCHES[i] + "m"
            best_camelot = CAMELOT_MINOR[i]
            
    formatted_camelot = best_camelot.replace("A", "m").replace("B", "d")
    return bpm, f"{best_key_name} ({formatted_camelot})"

def main():
    print("[*] Leyendo setlist.csv...")
    with open("setlist.csv", "r", encoding="utf-8") as f:
        lines = list(csv.reader(f))
        
    header = lines[0]
    rows = lines[1:]
    
    keys_db = {}
    updated_rows = [header]
    
    for idx, row in enumerate(rows):
        if not row or not row[0].strip():
            continue
            
        title = row[0].strip()
        lower_title = title.lower()
        youtube_id = None
        for key, val in YT_LOOKUP.items():
            if key in lower_title:
                youtube_id = val
                break
                
        if not youtube_id:
            print(f"[{idx+1}/{len(rows)}] Saltando (sin ID): {title}")
            updated_rows.append(row)
            continue
            
        m4a_path = f"audio/{youtube_id}.m4a"
        mp3_path = f"audio/{youtube_id}.mp3"
        target_path = m4a_path if os.path.exists(m4a_path) else (mp3_path if os.path.exists(mp3_path) else None)
        
        if not target_path:
            print(f"[{idx+1}/{len(rows)}] Saltando (archivo no encontrado): {title}")
            updated_rows.append(row)
            continue
            
        try:
            print(f"[{idx+1}/{len(rows)}] Analizando: {title}...")
            bpm, key_str = analyze_audio_direct(target_path)
            
            # Actualizar fila
            row[4] = str(bpm)
            row[5] = key_str
            keys_db[title] = {
                "bpm": bpm,
                "key": key_str
            }
            print(f"    -> BPM: {bpm} | Clave: {key_str}")
        except Exception as e:
            print(f"    -> Error analizando {title}: {e}")
            
        updated_rows.append(row)
        
    print("\n[*] Sobrescribiendo setlist.csv con datos acústicos reales...")
    with open("setlist.csv", "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerows(updated_rows)
        
    print("[*] Guardando keys_database.json...")
    with open("keys_database.json", "w", encoding="utf-8") as f:
        json.dump(keys_db, f, indent=4, ensure_ascii=False)
        
    print("[+] Análisis masivo de 50 canciones finalizado con éxito!")

if __name__ == "__main__":
    main()
