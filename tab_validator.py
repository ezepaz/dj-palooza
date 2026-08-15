import re
import csv
import sys
import subprocess
import os

# Note definitions
NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
STRING_PITCHES = {'G': 31, 'D': 26, 'A': 21, 'E': 16} # E1=16 (approx midi note offsets just for relative calc)

def get_scale_notes(root_note, is_minor=True):
    root_idx = NOTES.index(root_note)
    if is_minor:
        # Natural Minor: W, H, W, W, H, W, W (2, 1, 2, 2, 1, 2, 2)
        intervals = [0, 2, 3, 5, 7, 8, 10]
    else:
        # Major: W, W, H, W, W, W, H (2, 2, 1, 2, 2, 2, 1)
        intervals = [0, 2, 4, 5, 7, 9, 11]
    
    return [NOTES[(root_idx + i) % 12] for i in intervals]

def parse_tab_notes(tab_text):
    used_notes = set()
    lines = tab_text.strip().split('\n')
    for line in lines:
        if not line.strip() or '|' not in line:
            continue
        parts = line.split('|')
        string_name = parts[0].strip()
        if string_name not in STRING_PITCHES:
            continue
        
        base_pitch = STRING_PITCHES[string_name]
        frets = re.findall(r'\d+', parts[1])
        for fret in frets:
            note_idx = (base_pitch + int(fret)) % 12
            used_notes.add(NOTES[note_idx])
            
    return list(used_notes)

def run_validation():
    print("Iniciando validacion...")
    
    # 1. Read app.js to find tab tracks and their notes
    try:
        with open("app.js", "r", encoding="utf-8") as f:
            app_js_content = f.read()
    except Exception as e:
        print(f"Error al leer app.js: {e}")
        return

    # Extract BASS_TABS_DATABASE dict
    tab_match = re.search(r'const BASS_TABS_DATABASE = ({.*?});', app_js_content, re.DOTALL)
    if not tab_match:
        print("No se encontró BASS_TABS_DATABASE en app.js")
        return
        
    # We will use a quick hack to parse JS object into a dictionary for python
    # This is a bit brittle, but we can extract keys and 'text' fields with regex
    tracks = {}
    
    # split by song name
    song_blocks = re.split(r'"([\w\s\'\(\)\-]+)": \[', tab_match.group(1))
    
    for i in range(1, len(song_blocks), 2):
        song_name = song_blocks[i].strip()
        block_content = song_blocks[i+1]
        
        # find all "text": "..."
        texts = re.findall(r'"text": "(.*?)"', block_content.replace('\n', '\\n'))
        
        all_notes = set()
        for t in texts:
            # un-escape newlines
            clean_t = t.replace('\\n', '\n')
            notes = parse_tab_notes(clean_t)
            all_notes.update(notes)
            
        tracks[song_name.lower()] = list(all_notes)

    print(f"Se encontraron {len(tracks)} canciones con tablaturas.")

    # 2. Read setlist.csv
    with open("setlist.csv", "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)
        csv_rows = list(reader)

    # 3. Read keys_database.json for fast validation without re-running librosa
    if not os.path.exists("keys_database.json"):
        print("keys_database.json no encontrado.")
        return
        
    import json
    with open("keys_database.json", "r", encoding="utf-8") as f:
        keys_db = json.load(f)

    errors_count = 0
    success_count = 0

    for title, used_notes in tracks.items():
        # Find key in db
        matched_key = None
        for db_title, db_data in keys_db.items():
            if db_title.lower() == title or title in db_title.lower() or db_title.lower() in title:
                matched_key = db_data["key"]
                break
                
        if not matched_key:
            continue
            
        # Parse detected key
        match = re.match(r'([A-G]#?m?)\s*\(', matched_key)
        if match:
            k = match.group(1)
            is_minor = k.endswith('m')
            root = k.replace('m', '')
            
            scale_notes = get_scale_notes(root, is_minor)
            out_of_scale = [n for n in used_notes if n not in scale_notes]
            if out_of_scale:
                print(f"[WARN] {title} ({matched_key}): Notas {out_of_scale} fuera de escala {scale_notes}")
                errors_count += 1
            else:
                success_count += 1

    print(f"\n--- REPORTE FINAL ---")
    print(f"[OK] Canciones en escala exacta: {success_count} / {success_count + errors_count}")
    print(f"[WARN] Canciones con errores de escala: {errors_count}")

if __name__ == "__main__":
    run_validation()
