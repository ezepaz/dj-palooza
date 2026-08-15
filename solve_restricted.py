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

for idx, t in enumerate(tracks):
    t["original_index"] = idx + 1

# Intro and Outro are fixed at their positions
intro_track = tracks[0]
outro_track = tracks[-1]
pool = tracks[1:-1]

print(f"Total pool tracks: {len(pool)}")

def run_solver(max_disp):
    print(f"\n--- Running solver with max_displacement = {max_disp} ---")
    solutions = []
    
    def solve(current_path, remaining_pool):
        prev = current_path[-1]
        target_pos = len(current_path) + 1
        
        # Count remaining for Cimiento pruning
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
            
        # Get candidates within displacement and compatible with prev
        candidates = []
        for t in remaining_pool:
            if abs(t["original_index"] - target_pos) <= max_disp:
                if abs(t["bpm"] - prev["bpm"]) <= 3:
                    if not ("cimiento" in prev["layer"].lower() and "cimiento" in t["layer"].lower()):
                        candidates.append(t)
                        
        # Sort candidates to prioritize those closer to their original position
        candidates.sort(key=lambda x: (abs(x["original_index"] - target_pos), abs(x["bpm"] - prev["bpm"])))
        
        for t in candidates:
            new_path = current_path + [t]
            new_pool = [x for x in remaining_pool if x != t]
            if solve(new_path, new_pool):
                return True
        return False

    start = time.time()
    success = solve([intro_track], pool)
    end = time.time()
    
    print(f"Duration: {end - start:.4f} seconds.")
    if success and solutions:
        print(f"SUCCESS! Found solution with max_displacement = {max_disp}!")
        return solutions[0]
    else:
        print(f"Failed to find solution with max_displacement = {max_disp}.")
        return None

# Try different displacements from 2 to 10
for d in range(2, 11):
    sol = run_solver(d)
    if sol:
        # Write back to setlist.csv
        with open('setlist.csv', 'w', newline='', encoding='utf-8') as f:
            w = csv.writer(f)
            w.writerow(header)
            for t in sol:
                w.writerow(t["original_row"])
        print("\nSuccessfully updated 'setlist.csv' with the new valid order!")
        break
else:
    print("\nCould not find a valid order for any displacement up to 10.")
