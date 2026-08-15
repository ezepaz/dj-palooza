import csv
import random
import math
import sys

# Read setlist
with open('setlist.csv', 'r', encoding='utf-8') as f:
    r = csv.reader(f)
    header = next(r)
    tracks = list(r)

# Map tracks
track_list = []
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
    track_list.append({
        "original_index": i + 1,
        "title": title,
        "artist": artist,
        "layer": layer,
        "energy": energy,
        "bpm": bpm,
        "key": key,
        "entry": entry,
        "exit": exit,
        "notes": notes,
        "row": t
    })

def calculate_loss(seq):
    cimiento_violations = 0
    bpm_violations = 0
    displacement = 0
    
    for i in range(len(seq)):
        # Displacement penalty
        displacement += (seq[i]["original_index"] - (i + 1)) ** 2
        
        if i > 0:
            # Check Cimiento violation
            is_prev_c = "cimiento" in seq[i-1]["layer"].lower()
            is_curr_c = "cimiento" in seq[i]["layer"].lower()
            if is_prev_c and is_curr_c:
                cimiento_violations += 1
                
            # Check BPM violation
            if abs(seq[i]["bpm"] - seq[i-1]["bpm"]) > 3:
                bpm_violations += 1
                
    # We weigh violations very heavily
    loss = cimiento_violations * 1000000 + bpm_violations * 1000000 + displacement
    return loss, cimiento_violations, bpm_violations

# First and last are fixed
fixed_first = track_list[0]
fixed_last = track_list[-1]
pool = track_list[1:-1]

current_seq = [fixed_first] + list(pool) + [fixed_last]
current_loss, c_v, b_v = calculate_loss(current_seq)

print(f"Original Setlist: Cimiento Violations = {c_v}, BPM Violations = {b_v}, Loss = {current_loss}")

if c_v == 0 and b_v == 0:
    print("No changes needed. Setlist is already valid!")
    sys.exit(0)

# Simulated Annealing parameters
temp = 1000.0
cooling_rate = 0.9999
min_temp = 0.01
iterations = 0
best_seq = current_seq
best_loss = current_loss

random.seed(42)

while temp > min_temp:
    iterations += 1
    
    # Choose two random indices in the pool to swap (indices 1 to len-2)
    idx1 = random.randint(1, len(current_seq) - 2)
    idx2 = random.randint(1, len(current_seq) - 2)
    while idx1 == idx2:
        idx2 = random.randint(1, len(current_seq) - 2)
        
    # Swap
    new_seq = list(current_seq)
    new_seq[idx1], new_seq[idx2] = new_seq[idx2], new_seq[idx1]
    
    new_loss, new_cv, new_bv = calculate_loss(new_seq)
    
    # Acceptance probability
    diff = new_loss - current_loss
    if diff < 0:
        accept = True
    else:
        # Avoid math overflow by capping diff/temp
        try:
            accept = random.random() < math.exp(-diff / temp)
        except OverflowError:
            accept = False
            
    if accept:
        current_seq = new_seq
        current_loss = new_loss
        
        if current_loss < best_loss:
            best_seq = current_seq
            best_loss = current_loss
            
            best_cv = new_cv
            best_bv = new_bv
            if best_cv == 0 and best_bv == 0:
                print(f"SOLUTION FOUND! Iteration: {iterations}, Loss: {best_loss}")
                break
                
    temp *= cooling_rate

# Print best result
_, final_cv, final_bv = calculate_loss(best_seq)
print(f"\nFinal Best Setlist: Cimiento Violations = {final_cv}, BPM Violations = {final_bv}, Loss = {best_loss}")

if final_cv == 0 and final_bv == 0:
    # Write back to setlist.csv
    with open('setlist.csv', 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f)
        w.writerow(header)
        for t in best_seq:
            w.writerow(t["row"])
    print("Updated 'setlist.csv' with the valid reordered setlist!")
    
    # Print the sequence and displacements
    for i, t in enumerate(best_seq):
        disp = i + 1 - t["original_index"]
        disp_str = f" ({disp:+})" if disp != 0 else ""
        print(f"{i+1:02d}. {t['title']}{disp_str} ({t['layer']}, {t['bpm']} BPM)")
else:
    print("Could not find a valid order using Simulated Annealing.")
