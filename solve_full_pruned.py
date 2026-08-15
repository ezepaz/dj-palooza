import csv
import sys
import time

# Read all tracks from the current setlist.csv
with open('setlist.csv', 'r', encoding='utf-8') as f:
    r = csv.reader(f)
    header = next(r)
    tracks = []
    for row in r:
        if row and row[0].strip():
            title = row[0].strip()
            artist = row[1].strip()
            layer = row[2].strip()
            energy = int(row[3])
            bpm = int(row[4])
            key = row[5].strip()
            entry = int(row[6])
            exit = int(row[7])
            notes = row[8].strip()
            
            # Map layer based on app override
            calc_layer = "Cimiento" if "parties" in title.lower() else layer
            
            tracks.append({
                "title": title,
                "artist": artist,
                "layer": calc_layer,
                "energy": energy,
                "bpm": bpm,
                "key": key,
                "entry": entry,
                "exit": exit,
                "notes": notes,
                "original_row": row
            })

# Intro must be first, La Ultima Lagrima must be last
intro_track = None
outro_track = None
pool = []

for t in tracks:
    if "intro (tale" in t["title"].lower():
        intro_track = t
    elif "ultima lagrima" in t["title"].lower():
        outro_track = t
    else:
        pool.append(t)

print(f"Total pool tracks to arrange: {len(pool)}")

# Let's count total Cimientos vs Non-Cimientos
tot_c = sum(1 for t in tracks if "cimiento" in t["layer"].lower())
tot_n = sum(1 for t in tracks if "cimiento" not in t["layer"].lower())
print(f"Total Cimientos: {tot_c}, Total Non-Cimientos: {tot_n}")

solutions = []

def solve_full(current_path, remaining_pool):
    prev = current_path[-1]
    
    # Pruning based on counts of Cimientos and Non-Cimientos
    c_count = sum(1 for t in remaining_pool if "cimiento" in t["layer"].lower())
    n_count = sum(1 for t in remaining_pool if "cimiento" not in t["layer"].lower())
    if "cimiento" in outro_track["layer"].lower():
        c_count += 1
    else:
        n_count += 1
        
    if "cimiento" in prev["layer"].lower():
        if c_count > n_count:
            return False
    else:
        if c_count > n_count + 1:
            return False
            
    if not remaining_pool:
        # Check transition to outro
        if abs(outro_track["bpm"] - prev["bpm"]) <= 3:
            if not ("cimiento" in prev["layer"].lower() and "cimiento" in outro_track["layer"].lower()):
                solutions.append(current_path + [outro_track])
                return True
        return False
        
    # To speed up, we sort remaining_pool to prioritize tracks with BPM close to prev["bpm"]
    candidates = []
    for t in remaining_pool:
        if abs(t["bpm"] - prev["bpm"]) <= 3:
            if not ("cimiento" in prev["layer"].lower() and "cimiento" in t["layer"].lower()):
                candidates.append(t)
                
    # Sort candidates by BPM closeness to keep BPM transitions smooth, then by energy
    candidates.sort(key=lambda x: (abs(x["bpm"] - prev["bpm"]), abs(x["energy"] - prev["energy"])))
    
    for t in candidates:
        new_path = current_path + [t]
        new_pool = [x for x in remaining_pool if x != t]
        if solve_full(new_path, new_pool):
            return True
            
    return False

start_time = time.time()
solve_full([intro_track], pool)
end_time = time.time()

print(f"Search completed in {end_time - start_time:.4f} seconds.")

if solutions:
    print("¡SE ENCONTRÓ UNA SECUENCIA COMPLETA DE 55 TEMAS VÁLIDA!")
    sol = solutions[0]
    
    # Write the new setlist to setlist.csv (overwriting it directly)
    with open('setlist.csv', 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(header)
        for t in sol:
            w.writerow(t["original_row"])
            
    print("El setlist reordenado se guardó en 'setlist.csv'.")
    
    # Print the sequence
    for i, t in enumerate(sol):
        print(f"{i+1:02d}. {t['title']} ({t['layer']}, {t['bpm']} BPM, E{t['energy']})")
else:
    print("No se encontró ningún orden de 55 temas válido bajo las restricciones de BPM y Cimientos.")
