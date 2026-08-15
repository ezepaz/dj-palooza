import csv
import itertools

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

# We want to find a window ending at the last track (index 54)
# Let's try different window sizes W, from 5 to 25
last_index = len(track_dicts) - 1 # 54 (track 55)

for W in range(5, 25):
    start_win_idx = last_index - W + 1
    # The track just before the window is fixed
    fixed_prev = track_dicts[start_win_idx - 1]
    # The last track is fixed
    fixed_last = track_dicts[last_index]
    
    # The pool of tracks to permute are from start_win_idx to last_index - 1
    pool = track_dicts[start_win_idx : last_index]
    
    print(f"Checking window size W={W} (from track {start_win_idx+1} to {last_index+1}). Pool size: {len(pool)}.")
    
    solutions = []
    
    def solve(current_path, remaining_pool):
        if not remaining_pool:
            # Check transition to fixed_last
            prev_t = current_path[-1]
            if abs(fixed_last["bpm"] - prev_t["bpm"]) <= 3:
                if not (prev_t["layer"] == "Cimiento" and fixed_last["layer"] == "Cimiento"):
                    solutions.append(current_path + [fixed_last])
                    if len(solutions) >= 3:
                        return True
            return False
            
        prev_t = current_path[-1]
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
        print(f"SUCCESS! Found solutions for W={W}!")
        for idx, sol in enumerate(solutions):
            print(f"Solution {idx+1}:")
            for t in sol:
                print(f"  Track {t['original_index']}: {t['title']} ({t['layer']}, {t['bpm']} BPM)")
        break
else:
    print("No solutions found for any window size up to 24.")
