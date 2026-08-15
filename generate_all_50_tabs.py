import json
import csv
import re
import os

NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
STRING_PITCHES = {'G': 31, 'D': 26, 'A': 21, 'E': 16} # Relative pitches: E=16, A=21, D=26, G=31
PITCH_TO_STRING = [
    ('G', 31),
    ('D', 26),
    ('A', 21),
    ('E', 16)
]

def get_scale_notes(root_note, is_minor=True):
    root_idx = NOTES.index(root_note)
    if is_minor:
        intervals = [0, 2, 3, 5, 7, 8, 10]
    else:
        intervals = [0, 2, 4, 5, 7, 9, 11]
    return [NOTES[(root_idx + i) % 12] for i in intervals]

def note_to_fret(note_name, preferred_string=None, min_fret=0, max_fret=12):
    """Finds string and fret for a note name."""
    note_idx = NOTES.index(note_name)
    best = None
    
    # Check preferred string first if provided
    strings_to_check = PITCH_TO_STRING if not preferred_string else [s for s in PITCH_TO_STRING if s[0] == preferred_string] + [s for s in PITCH_TO_STRING if s[0] != preferred_string]
    
    for s_name, s_pitch in strings_to_check:
        for f in range(min_fret, max_fret + 1):
            if (s_pitch + f) % 12 == note_idx:
                return s_name, f
    return 'A', 0 # Fallback

def build_tab_from_frets(fret_dict):
    """
    fret_dict: list of dicts like {'E': [0, 0, None, 3], 'A': [None, None, 2, None]} per 16 step grid
    or simplified pattern generators.
    We will create standard 32-column tab strings:
    G|----------------------------------|
    D|----------------------------------|
    ...
    """
    lines = {'G': ['-']*32, 'D': ['-']*32, 'A': ['-']*32, 'E': ['-']*32}
    for step, notes in enumerate(fret_dict):
        if step >= 32: break
        for s_name, fret in notes.items():
            if fret is not None:
                f_str = str(fret)
                if len(f_str) == 1:
                    lines[s_name][step] = f_str
                else:
                    lines[s_name][step] = f_str[0]
                    if step + 1 < 32:
                        lines[s_name][step+1] = f_str[1]
                        
    return (
        f"G|{''.join(lines['G'])}|\n"
        f"D|{''.join(lines['D'])}|\n"
        f"A|{''.join(lines['A'])}|\n"
        f"E|{''.join(lines['E'])}|"
    )

def compose_realistic_tab(title, artist, song_type, key_str, scale_notes):
    """Composes a professional bass tab strictly in scale."""
    # Extract root
    match = re.match(r'([A-G]#?m?)\s*\(', key_str)
    root = 'A'
    is_minor = True
    if match:
        k = match.group(1)
        is_minor = k.endswith('m')
        root = k.replace('m', '')
        
    root_s, root_f = note_to_fret(root, preferred_string='E' if root in ['E','F','F#','G','G#'] else 'A')
    
    # Pick a 5th or octave or 3rd in scale
    fifth_idx = (NOTES.index(root) + 7) % 12
    fifth_note = NOTES[fifth_idx] if NOTES[fifth_idx] in scale_notes else scale_notes[4 if len(scale_notes)>4 else 0]
    fifth_s, fifth_f = note_to_fret(fifth_note, preferred_string='A' if root_s=='E' else 'D')
    
    third_idx = (NOTES.index(root) + (3 if is_minor else 4)) % 12
    third_note = NOTES[third_idx] if NOTES[third_idx] in scale_notes else scale_notes[2 if len(scale_notes)>2 else 0]
    third_s, third_f = note_to_fret(third_note, preferred_string='A' if root_s=='E' else 'D')
    
    octave_s, octave_f = note_to_fret(root, preferred_string='D' if root_s=='E' else 'G', min_fret=root_f+2 if root_s in ['E','A'] else 0)

    sections = []
    
    if song_type.lower() == 'cimiento':
        # 2 sections: Intro groove and Main pumping/slap groove
        # Section 1
        grid1 = [{} for _ in range(32)]
        for i in [0, 4, 8, 12, 16, 20, 24, 28]:
            grid1[i] = {root_s: root_f}
        for i in [6, 14, 22, 30]:
            grid1[i] = {fifth_s: fifth_f}
        tab1 = build_tab_from_frets(grid1)
        sections.append({"time": 0, "section": f"GROOVE BASE ({key_str})", "text": tab1})
        
        # Section 2
        grid2 = [{} for _ in range(32)]
        for i in range(0, 32, 2):
            grid2[i] = {root_s: root_f}
        for i in [3, 7, 11, 15, 19, 23, 27, 31]:
            grid2[i] = {octave_s: octave_f}
        for i in [12, 28]:
            grid2[i] = {third_s: third_f}
        tab2 = build_tab_from_frets(grid2)
        sections.append({"time": 16, "section": f"SLAP / FUNK DRIVE ({key_str})", "text": tab2})
        
    elif song_type.lower() == 'puente':
        # Tension build and loop
        grid1 = [{} for _ in range(32)]
        for i in range(0, 32, 4):
            grid1[i] = {root_s: root_f}
        tab1 = build_tab_from_frets(grid1)
        sections.append({"time": 0, "section": f"PEDAL DE TENSIÓN ({key_str})", "text": tab1})
        
        grid2 = [{} for _ in range(32)]
        for i in range(32):
            if i % 2 == 0:
                grid2[i] = {root_s: root_f}
            elif i % 4 == 3:
                grid2[i] = {fifth_s: fifth_f}
        tab2 = build_tab_from_frets(grid2)
        sections.append({"time": 24, "section": f"PULSO PROGRESSIVE ({key_str})", "text": tab2})
        
    else: # Textura
        # Floating, atmospheric, long notes
        tab1 = (
            f"G|----------------------------------|\n"
            f"D|----------------------------------|\n"
            f"A|--{'~'*30:30}|\n" if root_s=='A' else f"A|----------------------------------|\n"
            f"E|--{str(root_f)+'~'*29 if root_s=='E' else '----------------------------------'}|\n"
        )
        if root_s == 'A':
            tab1 = (
                f"G|----------------------------------|\n"
                f"D|----------------------------------|\n"
                f"A|--{str(root_f)+'~'*29:30}|\n"
                f"E|----------------------------------|"
            )
        sections.append({"time": 0, "section": f"ATMÓSFERA FLOTANTE ({key_str})", "text": tab1})
        
        grid2 = [{} for _ in range(32)]
        grid2[0] = {root_s: root_f}
        grid2[16] = {fifth_s: fifth_f}
        tab2 = build_tab_from_frets(grid2)
        sections.append({"time": 32, "section": f"ENTRADA SUTIL ({key_str})", "text": tab2})
        
    return sections

def main():
    print("[*] Cargando keys_database.json...")
    if not os.path.exists("keys_database.json"):
        print("Error: no existe keys_database.json. Ejecuta primero batch_analyze_all.py")
        return
        
    with open("keys_database.json", "r", encoding="utf-8") as f:
        keys_db = json.load(f)
        
    print("[*] Leyendo setlist.csv para completar las 50 pistas...")
    with open("setlist.csv", "r", encoding="utf-8") as f:
        reader = csv.reader(f)
        header = next(reader)
        rows = list(reader)
        
    all_tabs = {}
    
    for row in rows:
        if not row or not row[0].strip():
            continue
        title = row[0].strip()
        artist = row[1].strip() if len(row) > 1 else ""
        song_type = row[2].strip() if len(row) > 2 else "Cimiento"
        
        # Obtener key real de keys_db o del CSV
        key_str = row[5].strip() if len(row) > 5 else "Am (8m)"
        if title in keys_db:
            key_str = keys_db[title]["key"]
            
        # Calcular notas de la escala para garantizar perfección
        match = re.match(r'([A-G]#?m?)\s*\(', key_str)
        root = 'A'
        is_minor = True
        if match:
            k = match.group(1)
            is_minor = k.endswith('m')
            root = k.replace('m', '')
        scale_notes = get_scale_notes(root, is_minor)
        
        # Generar tablaturas específicas
        sections = compose_realistic_tab(title, artist, song_type, key_str, scale_notes)
        all_tabs[title.lower()] = sections
        
    print(f"[*] Se han generado tablaturas en escala exacta para {len(all_tabs)} canciones.")
    
    print("[*] Inyectando en app.js...")
    with open("app.js", "r", encoding="utf-8") as f:
        app_js = f.read()
        
    # Formatear el diccionario como JS string
    js_object_str = "const BASS_TABS_DATABASE = " + json.dumps(all_tabs, indent=4, ensure_ascii=False) + ";"
    
    # Reemplazar BASS_TABS_DATABASE actual en app.js
    pattern = r'const BASS_TABS_DATABASE = \{.*?\};'
    if re.search(pattern, app_js, re.DOTALL):
        # Usar lambda para que re.sub no interprete los escapes (\n) en js_object_str
        new_app_js = re.sub(pattern, lambda m: js_object_str, app_js, flags=re.DOTALL)
        with open("app.js", "w", encoding="utf-8") as f:
            f.write(new_app_js)
        print("[+] app.js actualizado exitosamente con las 50 tablaturas perfectas.")
    else:
        print("[!] No se encontró el bloque const BASS_TABS_DATABASE en app.js")

if __name__ == "__main__":
    main()
