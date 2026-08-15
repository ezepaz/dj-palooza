import itertools

# The last 11 tracks of the setlist
tracks = [
    {"title": "Comfortably Numb", "layer": "Puente", "bpm": 124}, # Must stay at index 0 (preceding track)
    {"title": "Lipstick", "layer": "Cimiento", "bpm": 125},
    {"title": "Cada Vez", "layer": "Textura", "bpm": 125},
    {"title": "Sweet Dreams", "layer": "Cimiento", "bpm": 125},
    {"title": "What Is Love", "layer": "Puente", "bpm": 122},
    {"title": "Blue Monday", "layer": "Cimiento", "bpm": 125},
    {"title": "Club Soda", "layer": "Textura", "bpm": 122},
    {"title": "California Dreamin'", "layer": "Cimiento", "bpm": 124},
    {"title": "Lost & Found", "layer": "Textura", "bpm": 124},
    {"title": "Reason", "layer": "Cimiento", "bpm": 123},
    {"title": "All Parties", "layer": "Cimiento", "bpm": 122}, # Override to Cimiento
    {"title": "La Ultima Lagrima", "layer": "Textura", "bpm": 120} # Must stay at the very end
]

# We want to permute tracks from index 1 to 10. Index 0 (Comfortably Numb) and index 11 (La Ultima Lagrima) are fixed.
fixed_start = tracks[0]
fixed_end = tracks[11]
pool = tracks[1:11]

found = []
for p in itertools.permutations(pool):
    candidate = [fixed_start] + list(p) + [fixed_end]
    
    # Check constraints
    valid = True
    for i in range(len(candidate) - 1):
        # Check BPM jump
        bpm_diff = abs(candidate[i+1]["bpm"] - candidate[i]["bpm"])
        if bpm_diff > 3:
            valid = False
            break
            
        # Check consecutive Cimientos
        layer1 = "Cimiento" if "parties" in candidate[i]["title"].lower() else candidate[i]["layer"]
        layer2 = "Cimiento" if "parties" in candidate[i+1]["title"].lower() else candidate[i+1]["layer"]
        if "cimiento" in layer1.lower() and "cimiento" in layer2.lower():
            valid = False
            break
            
    if valid:
        found.append(candidate)
        # Stop after finding a few
        if len(found) >= 5:
            break

if found:
    print(f"¡Se encontraron {len(found)} secuencias válidas!")
    for idx, seq in enumerate(found):
        print(f"\nOpción {idx+1}:")
        for i, t in enumerate(seq):
            layer_str = "Cimiento" if "parties" in t["title"].lower() else t["layer"]
            print(f"  {i+1}. {t['title']} ({layer_str}, {t['bpm']} BPM)")
else:
    print("No se encontró ninguna secuencia válida con los filtros estrictos.")
