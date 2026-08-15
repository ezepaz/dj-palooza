import csv

with open('setlist.csv', 'r', encoding='utf-8') as f:
    r = csv.reader(f)
    header = next(r)
    tracks = list(r)

print('=== ANÁLISIS DE TRANSICIONES ===')
prev_bpm = None
prev_layer = None
prev_title = ''
violations = 0
jumps = 0

for i, t in enumerate(tracks):
    title = t[0]
    artist = t[1]
    layer = t[2]
    energy = int(t[3])
    bpm = int(t[4])
    key = t[5]
    
    # Override for All Parties
    calc_layer = "Cimiento" if "parties" in title.lower() else layer
    
    if prev_bpm is not None:
        diff = bpm - prev_bpm
        abs_diff = abs(diff)
        
        is_prev_cimiento = "cimiento" in prev_layer.lower()
        is_curr_cimiento = "cimiento" in calc_layer.lower()
        
        if is_prev_cimiento and is_curr_cimiento:
            print(f'[ALERTA ESTRUCTURA] Cimientos consecutivos en Tema {i+1}: "{prev_title}" y "{title}"')
            violations += 1
            
        if abs_diff > 3:
            print(f'[ALERTA BPM] Salto de {diff:+} BPM entre Tema {i}: "{prev_title}" ({prev_bpm} BPM) y Tema {i+1}: "{title}" ({bpm} BPM)')
            jumps += 1
            
    prev_bpm = bpm
    prev_layer = calc_layer
    prev_title = title

print(f'\nTotal temas analizados: {len(tracks)}')
print(f'Total saltos bruscos BPM (> 3 BPM): {jumps}')
print(f'Total violaciones Cimiento-Cimiento: {violations}')
