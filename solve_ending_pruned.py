import csv
import sys

# Read current setlist
with open('setlist.csv', 'r', encoding='utf-8') as f:
    r = csv.reader(f)
    header = next(r)
    tracks = list(r)

# Map tracks to dicts
track_dicts = []
for i, t in enumerate(tracks):
    title = t[0]
    artist = t[1]
    layer = "Cimiento" if "parties" in title.lower() else t[2]
    energy = int(t[3])
    bpm = int(t[4])
    key = t[5]
    entry = int(t[6])
    exit = int(t[7])
    notes = t[8]
    track_dicts.append({
        "original_index": i + 1,
        "title": title,
        "artist": artist,
        "layer": layer,
        "energy": energy,
        "bpm": bpm,
        "key": key,
        "entry": entry,
        "exit": exit,
        "notes": notes
    })

last_index = len(track_dicts) - 1

# Try window sizes W from 5 to 55
for W in range(5, 56):
    start_win_idx = last_index - W + 1
    if start_win_idx < 1:
        continue
    fixed_prev = track_dicts[start_win_idx - 1]
    fixed_last = track_dicts[last_index]
    pool = track_dicts[start_win_idx : last_index]
    
    # We want to find a path starting with fixed_prev, using all in pool, ending at fixed_last
    solutions = []
    
    def solve(current_path, remaining_pool):
        prev_t = current_path[-1]
        
        # Count remaining
        c_count = sum(1 for t in remaining_pool if t["layer"] == "Cimiento")
        n_count = sum(1 for t in remaining_pool if t["layer"] != "Cimiento")
        if fixed_last["layer"] == "Cimiento":
            c_count += 1
        else:
            n_count += 1
            
        # Pruning
        if prev_t["layer"] == "Cimiento":
            if c_count > n_count:
                return False
        else:
            if c_count > n_count + 1:
                return False
                
        if not remaining_pool:
            # Check transition to fixed_last
            if abs(fixed_last["bpm"] - prev_t["bpm"]) <= 3:
                if not (prev_t["layer"] == "Cimiento" and fixed_last["layer"] == "Cimiento"):
                    solutions.append(current_path + [fixed_last])
                    return True
            return False
            
        for i, t in enumerate(remaining_pool):
            if abs(t["bpm"] - prev_t["bpm"]) <= 3:
                if not (prev_t["layer"] == "Cimiento" and t["layer"] == "Cimiento"):
                    new_path = current_path + [t]
                    new_pool = remaining_pool[:i] + remaining_pool[i+1:]
                    if solve(new_path, new_pool):
                        return True
        return False

    solve([fixed_prev], pool)
    if solutions:
        print(f"\nSUCCESS! Found a valid sequence for W={W} (from track {start_win_idx+1} to {last_index+1})!")
        for idx, sol in enumerate(solutions):
            print(f"Solution {idx+1}:")
            for j, t in enumerate(sol):
                print(f"  Pos {start_win_idx + j + 1}: {t['title']} ({t['layer']}, {t['bpm']} BPM)")
        break
    else:
        print(f"Window W={W} (from track {start_win_idx+1}) has no solution.")
