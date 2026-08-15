import csv

# Read setlist
with open('setlist.csv', 'r', encoding='utf-8') as f:
    r = csv.reader(f)
    header = next(r)
    tracks = list(r)

# We want to perform swaps of adjacent tracks:
# (7, 8), (9, 10), (11, 12), ..., (51, 52)
# Remember tracks is 0-indexed:
# original track 7 is index 6. original track 8 is index 7.
# So we swap (6, 7), (8, 9), (10, 11), ..., (50, 51).

new_tracks = list(tracks)
for idx in range(6, 52, 2):
    # Swap idx and idx+1
    new_tracks[idx], new_tracks[idx+1] = new_tracks[idx+1], new_tracks[idx]

# Validate the new list
print('=== VALIDACIÓN DE LA PROPUESTA DE SWAPS ===')
prev_bpm = None
prev_layer = None
prev_title = ''
violations = 0
jumps = 0

for i, t in enumerate(new_tracks):
    title = t[0]
    layer = "Cimiento" if "parties" in title.lower() else t[2]
    bpm = int(t[4])
    
    if prev_bpm is not None:
        diff = bpm - prev_bpm
        abs_diff = abs(diff)
        
        is_prev_cimiento = "cimiento" in prev_layer.lower()
        is_curr_cimiento = "cimiento" in layer.lower()
        
        if is_prev_cimiento and is_curr_cimiento:
            print(f'[ALERTA ESTRUCTURA] Cimientos consecutivos en Tema {i+1}: "{prev_title}" y "{title}"')
            violations += 1
            
        if abs_diff > 3:
            print(f'[ALERTA BPM] Salto de {diff:+} BPM entre Tema {i}: "{prev_title}" ({prev_bpm} BPM) y Tema {i+1}: "{title}" ({bpm} BPM)')
            jumps += 1
            
    prev_bpm = bpm
    prev_layer = layer
    prev_title = title

print(f'\nTotal saltos bruscos BPM (> 3 BPM): {jumps}')
print(f'Total violaciones Cimiento-Cimiento: {violations}')
