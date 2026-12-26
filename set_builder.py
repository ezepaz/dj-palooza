"""
DJ PALOOZA — Armado de sets.

Generaliza la lógica de los solvers de dj-palooza (solve_heuristics.py,
solve_full_pruned.py, runJsSolver en app.js) para cualquier lista de temas:

  Reglas duras
    1. Nunca dos "Cimiento" seguidos.
    2. Salto de BPM entre temas consecutivos <= max_bpm_jump (3 por defecto).
    3. Primer y último tema fijos si se piden.

  Preferencias (desempate)
    - Mantener el orden original lo más posible.
    - Compatibilidad armónica (rueda Camelot).
    - BPM y energía cercanos.

Primero busca una solución exacta (búsqueda en profundidad con poda, como
solve_full_pruned.py). Si no la encuentra a tiempo, usa recocido simulado
(como runJsSolver) para minimizar las violaciones y las informa.
"""
import math
import random
import re
import time


def is_cimiento(t):
    return (t.get("layer") or "").strip().lower() == "cimiento" or "parties" in (t.get("title") or "").lower()


_CAM_RE = re.compile(r"(\d{1,2})\s*([ABabmMdD])")


def parse_camelot(value):
    """Acepta '8A', '8B', o el formato del CSV '8m' / '8d' / 'Am (8m)'."""
    if not value:
        return None
    m = _CAM_RE.search(str(value))
    if not m:
        return None
    n = int(m.group(1))
    letter = m.group(2).upper()
    letter = "A" if letter in ("A", "M") else "B"
    if not 1 <= n <= 12:
        return None
    return n, letter


def harmonic_distance(a, b):
    """0 = misma tonalidad, 1 = vecina/relativa, 2 = +-2 (subida de energía), 3+ = choque."""
    ca, cb = parse_camelot(a), parse_camelot(b)
    if not ca or not cb:
        return 1.5  # sin datos: neutral
    (na, la), (nb, lb) = ca, cb
    step = min((na - nb) % 12, (nb - na) % 12)
    if la == lb:
        return {0: 0, 1: 1, 2: 2}.get(step, 3 + step)
    # Distinta letra: relativa mayor/menor (mismo número) es compatible
    return 1 if step == 0 else 3 + step


def _bpm(t):
    try:
        return float(t.get("bpm") or 0)
    except (TypeError, ValueError):
        return 0.0


def transition_issues(a, b, max_bpm_jump):
    issues = []
    if is_cimiento(a) and is_cimiento(b):
        issues.append("cimiento")
    if _bpm(a) and _bpm(b) and abs(_bpm(a) - _bpm(b)) > max_bpm_jump + 1e-9:
        issues.append("bpm")
    return issues


def evaluate(seq, max_bpm_jump=3):
    violations = []
    for i in range(1, len(seq)):
        for kind in transition_issues(seq[i - 1], seq[i], max_bpm_jump):
            violations.append({"position": i, "type": kind,
                               "from": seq[i - 1].get("id"), "to": seq[i].get("id")})
    harmonic = [harmonic_distance(seq[i - 1].get("camelot") or seq[i - 1].get("key"),
                                  seq[i].get("camelot") or seq[i].get("key")) for i in range(1, len(seq))]
    return violations, harmonic


def build_set(tracks, first_id=None, last_id=None, max_bpm_jump=3, harmonic=True, time_limit=4.0, seed=None):
    """
    tracks: lista de dicts con id, bpm, layer, energy, camelot/key y opcionalmente originalIndex.
    Devuelve {"order": [ids], "exact": bool, "violations": [...], "harmonic": [...], "seconds": float}
    """
    rnd = random.Random(seed)
    start = time.time()
    items = [dict(t) for t in tracks]
    for i, t in enumerate(items):
        t.setdefault("originalIndex", i)
    by_id = {t["id"]: t for t in items}
    first = by_id.get(first_id) if first_id else None
    last = by_id.get(last_id) if last_id else None
    pool = [t for t in items if t is not first and t is not last]

    def hdist(a, b):
        if not harmonic:
            return 0
        return harmonic_distance(a.get("camelot") or a.get("key"), b.get("camelot") or b.get("key"))

    def ok(a, b):
        return not transition_issues(a, b, max_bpm_jump)

    # ------------------------------------------------------------------
    # 1) Búsqueda exacta con poda (igual criterio que solve_full_pruned.py)
    # ------------------------------------------------------------------
    solution = None
    deadline = start + time_limit * 0.6
    sys_limit = [0]

    def feasible_counts(prev, remaining):
        c = sum(1 for t in remaining if is_cimiento(t)) + (1 if last is not None and is_cimiento(last) else 0)
        n = len(remaining) - sum(1 for t in remaining if is_cimiento(t)) + (1 if last is not None and not is_cimiento(last) else 0)
        if prev is not None and is_cimiento(prev):
            return c <= n
        return c <= n + 1

    def dfs(path, remaining):
        nonlocal solution
        sys_limit[0] += 1
        if sys_limit[0] % 512 == 0 and time.time() > deadline:
            raise TimeoutError
        prev = path[-1] if path else None
        if not feasible_counts(prev, remaining):
            return False
        if not remaining:
            if last is None or prev is None or ok(prev, last):
                solution = path + ([last] if last is not None else [])
                return True
            return False
        pos = len(path)
        cands = [t for t in remaining if prev is None or ok(prev, t)]
        cands.sort(key=lambda t: (
            abs(t["originalIndex"] - pos),
            hdist(prev, t) if prev is not None else 0,
            abs(_bpm(t) - _bpm(prev)) if prev is not None else 0,
            abs((t.get("energy") or 3) - (prev.get("energy") or 3)) if prev is not None else 0,
        ))
        for t in cands:
            rest = [x for x in remaining if x is not t]
            if dfs(path + [t], rest):
                return True
        return False

    try:
        dfs([first] if first is not None else [], pool)
    except (TimeoutError, RecursionError):
        solution = None

    exact = solution is not None

    # ------------------------------------------------------------------
    # 2) Recocido simulado (como runJsSolver) si no hubo solución exacta
    # ------------------------------------------------------------------
    if solution is None:
        def cost(seq):
            full = ([first] if first is not None else []) + seq + ([last] if last is not None else [])
            c = 0.0
            for i in range(1, len(full)):
                c += 1_000_000 * len(transition_issues(full[i - 1], full[i], max_bpm_jump))
                c += 300 * max(0, hdist(full[i - 1], full[i]) - 1)
                c += 5 * abs(_bpm(full[i]) - _bpm(full[i - 1]))
            offset = 1 if first is not None else 0
            for i, t in enumerate(seq):
                c += 2 * (t["originalIndex"] - (i + offset)) ** 2 * 0.01
            return c

        # Arranque codicioso: siempre el candidato más compatible
        remaining = sorted(pool, key=lambda t: _bpm(t))
        seq = []
        prev = first
        while remaining:
            best = min(remaining, key=lambda t: (
                len(transition_issues(prev, t, max_bpm_jump)) if prev is not None else 0,
                hdist(prev, t) if prev is not None else 0,
                abs(_bpm(t) - _bpm(prev)) if prev is not None else 0))
            seq.append(best)
            remaining.remove(best)
            prev = best
        cur, cur_c = seq[:], cost(seq)
        best_seq, best_c = cur[:], cur_c
        temp = 1_000_000.0
        while time.time() - start < time_limit and len(cur) > 1:
            i, j = rnd.randrange(len(cur)), rnd.randrange(len(cur))
            if i == j:
                continue
            cand = cur[:]
            if rnd.random() < 0.5:
                cand[i], cand[j] = cand[j], cand[i]
            else:  # mover un tema a otra posición
                t = cand.pop(i)
                cand.insert(j, t)
            c = cost(cand)
            if c < cur_c or rnd.random() < math.exp(-(c - cur_c) / max(temp, 1e-9)):
                cur, cur_c = cand, c
                if c < best_c:
                    best_seq, best_c = cand[:], c
            temp *= 0.9995
        solution = ([first] if first is not None else []) + best_seq + ([last] if last is not None else [])

    violations, harm = evaluate(solution, max_bpm_jump)
    return {
        "order": [t["id"] for t in solution],
        "exact": exact and not violations,
        "violations": violations,
        "harmonic": harm,
        "seconds": round(time.time() - start, 3),
    }
