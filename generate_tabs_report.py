import csv
import re
import json
import os

# Read setlist
with open('setlist.csv', 'r', encoding='utf-8') as f:
    r = csv.reader(f)
    header = next(r)
    tracks = list(r)

# Parse app.js to extract BASS_TABS_DATABASE
with open('app.js', 'r', encoding='utf-8') as f:
    js_content = f.read()

# Extract the database string
start_match = re.search(r'const BASS_TABS_DATABASE = \{', js_content)
if not start_match:
    print("[-] Error: BASS_TABS_DATABASE not found in app.js")
    sys.exit(1)

# Simple bracket matching to find the end of the object
start_idx = start_match.end() - 1
brace_count = 1
end_idx = start_idx + 1

while brace_count > 0 and end_idx < len(js_content):
    char = js_content[end_idx]
    if char == '{':
        brace_count += 1
    elif char == '}':
        brace_count -= 1
    end_idx += 1

db_js_str = js_content[start_idx:end_idx]

# Clean up JavaScript object to make it valid JSON-like for parsing
# Replace single quotes, backslashes, line continuations, etc.
# Actually, it's easier to just parse it using a quick regex to extract the keys and array of sections.
# Each entry is like: "key": [ { time: X, section: "Y", text: "Z" }, ... ]
entries = re.findall(r'"([^"]+)":\s*\[\s*(.*?)\s*\]\s*,\s*(?="\w+"|(?:\r?\n)*\})', db_js_str, re.DOTALL)
if not entries:
    # Try alternate regex without trailing comma lookahead
    entries = re.findall(r'"([^"]+)":\s*\[\s*(.*?)\s*\]', db_js_str, re.DOTALL)

bass_tabs_db = {}
for key, content in entries:
    # Find all sections in this key
    sec_matches = re.findall(r'\{\s*time:\s*(\d+),\s*section:\s*"([^"]+)",\s*text:\s*"([^"]+?)"\s*\}', content.replace('\n', '\\n'), re.DOTALL)
    sections = []
    for t_str, sec_name, text_str in sec_matches:
        # Unescape text_str
        text = text_str.replace('\\n', '\n').replace('\\"', '"').replace('\\\\', '\\')
        sections.append({
            "time": int(t_str),
            "section": sec_name,
            "text": text
        })
    # Fallback to general regex if sections not found (e.g. key has single quotes or newlines)
    if not sections:
        # Match time, section, text with more flexible spacing
        sec_matches = re.finditer(r'time:\s*(\d+).*?section:\s*"([^"]+?)".*?text:\s*"(.*?)"', content, re.DOTALL)
        for m in sec_matches:
            sections.append({
                "time": int(m.group(1)),
                "section": m.group(2),
                "text": m.group(3).replace('\\n', '\n').replace('\\"', '"')
            })
    bass_tabs_db[key.strip()] = sections

# Dynamic Tab Generator helper
def get_root_note_for_key(key):
    norm = key.lower().strip()
    if "am" in norm or "a min" in norm or "8m" in norm: return 'E', '5'
    if "bm" in norm or "b min" in norm or "10m" in norm: return 'E', '7'
    if "cm" in norm or "c min" in norm or "5m" in norm: return 'A', '3'
    if "c#m" in norm or "c# min" in norm or "12m" in norm or "dbm" in norm: return 'A', '4'
    if "dm" in norm or "d min" in norm or "7m" in norm: return 'A', '5'
    if "ebm" in norm or "eb min" in norm or "2m" in norm or "d#m" in norm: return 'A', '6'
    if "em" in norm or "e min" in norm or "9m" in norm: return 'E', '0'
    if "fm" in norm or "f min" in norm or "4m" in norm: return 'E', '1'
    if "f#m" in norm or "f# min" in norm or "11m" in norm or "gbm" in norm: return 'E', '2'
    if "gm" in norm or "g min" in norm or "6m" in norm: return 'E', '3'
    if "g#m" in norm or "g# min" in norm or "1m" in norm or "abm" in norm: return 'E', '4'
    if "g mayor" in norm or "g major" in norm or "g maj" in norm or "g (9m)" in norm: return 'E', '3'
    if "c mayor" in norm or "c major" in norm or "c maj" in norm: return 'A', '3'
    if "d mayor" in norm or "d major" in norm or "d maj" in norm: return 'A', '5'
    if "e mayor" in norm or "e major" in norm or "e maj" in norm: return 'E', '0'
    if "f mayor" in norm or "f major" in norm or "f maj" in norm: return 'E', '1'
    if "a mayor" in norm or "a major" in norm or "a maj" in norm: return 'E', '5'
    if "b mayor" in norm or "b major" in norm or "b maj" in norm: return 'E', '7'
    return 'E', '0'

def generate_dynamic_tabs(key, layer, entry_bar, bpm_val):
    s, f = get_root_note_for_key(key)
    seconds_per_bar = 240 / bpm_val
    groove_start = int(round(max(0, (entry_bar - 1) * seconds_per_bar)))
    
    def format_line(str_name):
        if str_name == s:
            rep = 16 if len(f) == 1 else 8
            line = f"{str_name}|" + f"-{f}" * rep
            return line.ljust(36, "-") + "|"
        return f"{str_name}|----------------------------------|"
        
    def format_groove_line(str_name):
        if str_name == s:
            pat = f"--{f}---{f}-{f}---{f}---{f}-${f}---" if len(f) == 1 else f"-{f}---{f}-{f}---{f}---{f}-${f}-"
            line = f"{str_name}|" + pat.replace('$', f)
            return line.ljust(36, "-") + "|"
        return f"{str_name}|----------------------------------|"

    intro_text = "\n".join(format_line(ch) for ch in ['G', 'D', 'A', 'E'])
    groove_text = "\n".join(format_groove_line(ch) for ch in ['G', 'D', 'A', 'E'])
    
    return [
        {"time": 0, "section": f"INTRO - {layer.upper()} ({key})", "text": intro_text},
        {"time": groove_start, "section": f"GROOVE - {layer.upper()} (Bajo Real)", "text": groove_text}
    ]

# Build the markdown content
md_content = """# Revisión del Setlist de Bajo: Guía y Tablaturas para Eze

Este documento sirve como hoja de ruta ("Cheat Sheet") para el show de 3 horas. Contiene los 55 temas ordenados exactamente según el setlist corregido sin violaciones, detallando para cada uno su clave armónica, BPM, secciones del show y las tablaturas de bajo que se muestran en pantalla.

---

"""

for i, t in enumerate(tracks):
    title = t[0]
    artist = t[1]
    layer = t[2]
    energy = int(t[3])
    bpm = int(t[4])
    key = t[5]
    entry = int(t[6])
    exit = int(t[7])
    notes = t[8]
    
    # Try to find custom tabs
    tabs = None
    lower_title = title.lower()
    for db_key in bass_tabs_db:
        if db_key in lower_title:
            tabs = bass_tabs_db[db_key]
            break
            
    if not tabs:
        # Generate dynamic tabs
        tabs = generate_dynamic_tabs(key, layer, entry, bpm)
        
    # Append to markdown
    md_content += f"## {i+1:02d}. {title} - {artist}\n"
    md_content += f"**Métrica y Flujo:** BPM: `{bpm}` | Energía: `{energy}` | Capa: `{layer}` | Clave: `{key}` | Entrada: Compás `{entry}` | Salida: Compás `{exit}`\n\n"
    md_content += f"**Notas del Show:** *{notes}*\n\n"
    
    md_content += "### Tablaturas de Bajo:\n"
    for s_idx, sec in enumerate(tabs):
        sec_time = sec["time"]
        sec_name = sec["section"]
        sec_text = sec["text"]
        
        # Display nicely in code block
        md_content += f"#### [{sec_name}] (Tiempo sugerido de entrada: {sec_time}s)\n"
        md_content += f"```text\n{sec_text}\n```\n\n"
        
    md_content += "---\n\n"

# Write to the artifacts directory
artifact_path = "C:/Users/Big/.gemini/antigravity/brain/03ef4bd4-27fc-473e-be95-232ec65670b3/bass_tabs_review.md"
os.makedirs(os.path.dirname(artifact_path), exist_ok=True)
with open(artifact_path, "w", encoding="utf-8") as f:
    f.write(md_content)

print(f"[+] Tabs review generated successfully at: {artifact_path}")
