# DFS Backtracking Solver for DJ setlist path
import sys

# All tracks from Time to La Ultima Lagrima
tracks = [
    {"title": "Hans Zimmer - Time", "layer": "Puente", "bpm": 124}, # Fixed start
    {"title": "Domino", "layer": "Cimiento", "bpm": 126},
    {"title": "Tame Impala - Let It Happen", "layer": "Puente", "bpm": 125},
    {"title": "Gravity", "layer": "Cimiento", "bpm": 125},
    {"title": "Luna de miel", "layer": "Puente", "bpm": 125},
    {"title": "Hale Bopp", "layer": "Cimiento", "bpm": 125},
    {"title": "Comfortably Numb", "layer": "Puente", "bpm": 124},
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
    {"title": "La Ultima Lagrima", "layer": "Textura", "bpm": 120} # Fixed end
]

# We will solve for a path from index 1 to 16
fixed_start = tracks[0]
fixed_end = tracks[17]
pool = tracks[1:17]

solutions = []

def solve(current_path, remaining_pool):
    if len(current_path) == 17:
        # Check last transition to fixed_end
        last_track = current_path[-1]
        if abs(fixed_end["bpm"] - last_track["bpm"]) <= 3:
            layer1 = "Cimiento" if "parties" in last_track["title"].lower() else last_track["layer"]
            layer2 = "Cimiento" if "parties" in fixed_end["title"].lower() else fixed_end["layer"]
            if not ("cimiento" in layer1.lower() and "cimiento" in layer2.lower()):
                solutions.append(current_path + [fixed_end])
                if len(solutions) >= 5:
                    return True
        return False

    prev_track = current_path[-1]
    
    # Try next candidates from remaining_pool
    for i, t in enumerate(remaining_pool):
        # 1. Check BPM jump
        if abs(t["bpm"] - prev_track["bpm"]) > 3:
            continue
            
        # 2. Check consecutive Cimientos
        layer1 = "Cimiento" if "parties" in prev_track["title"].lower() else prev_track["layer"]
        layer2 = "Cimiento" if "parties" in t["title"].lower() else t["layer"]
        if "cimiento" in layer1.lower() and "cimiento" in layer2.lower():
            continue
            
        # Backtrack
        new_path = current_path + [t]
        new_pool = remaining_pool[:i] + remaining_pool[i+1:]
        if solve(new_path, new_pool):
            return True
            
    return False

solve([fixed_start], pool)

if solutions:
    print(f"¡Se encontraron {len(solutions)} secuencias de cierre perfectas!")
    for idx, seq in enumerate(solutions):
        print(f"\nSolución {idx+1}:")
        for i, t in enumerate(seq):
            layer_str = "Cimiento" if "parties" in t["title"].lower() else t["layer"]
            print(f"  {i+40}. {t['title']} ({layer_str}, {t['bpm']} BPM)")
else:
    print("No se encontró ningún orden válido para las pistas finales.")
