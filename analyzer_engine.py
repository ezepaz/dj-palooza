import sys
import json
import numpy as np
import warnings

# Suppress librosa warnings
warnings.filterwarnings("ignore")

try:
    import librosa
except ImportError:
    print(json.dumps({"error": "librosa no esta instalado."}))
    sys.exit(1)

# Camelot Wheel Mappings
# Pitches: C, C#, D, D#, E, F, F#, G, G#, A, A#, B
CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]
PITCHES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

def analyze_track(file_path):
    try:
        # Load up to 60 seconds to save CPU (mostly enough for key and BPM)
        y, sr = librosa.load(file_path, sr=22050, duration=60)
        
        # 1. BPM Detection
        onset_env = librosa.onset.onset_strength(y=y, sr=sr)
        tempo, _ = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr)
        bpm = round(float(tempo[0] if isinstance(tempo, np.ndarray) else tempo))
        
        # 2. Key Detection
        chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
        chroma_vals = np.sum(chroma, axis=1)
        
        # Krumhansl-Schmuckler profiles
        maj_profile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
        min_profile = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
        
        best_corr = -1
        best_key_name = ""
        best_camelot = ""
        
        for i in range(12):
            maj_shifted = np.roll(maj_profile, i)
            min_shifted = np.roll(min_profile, i)
            
            maj_corr = np.corrcoef(chroma_vals, maj_shifted)[0, 1]
            min_corr = np.corrcoef(chroma_vals, min_shifted)[0, 1]
            
            if maj_corr > best_corr:
                best_corr = maj_corr
                best_key_name = PITCHES[i]
                best_camelot = CAMELOT_MAJOR[i]
                
            if min_corr > best_corr:
                best_corr = min_corr
                best_key_name = PITCHES[i] + "m"
                best_camelot = CAMELOT_MINOR[i]
                
        # Format Camelot (e.g. 8A -> 8m to match our CSV convention, where A=m, B=d)
        formatted_camelot = best_camelot.replace("A", "m").replace("B", "d")
        
        result = {
            "bpm": bpm,
            "key": f"{best_key_name} ({formatted_camelot})"
        }
        print(json.dumps(result))
    except Exception as e:
        print(json.dumps({"error": str(e)}))

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No file path provided."}))
        sys.exit(1)
    
    analyze_track(sys.argv[1])
