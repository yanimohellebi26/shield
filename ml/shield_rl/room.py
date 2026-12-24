"""How much is there left to gain? The agent against itself with a search on top, then with a search that sees the hidden cards.

usage: python -m shield_rl.room runs/table/last.pt --players 2 4 --playouts 256 1024
"""
import argparse
import os
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")


def one(job):
    import torch

    from .engine import HARD
    from .evaluate import Thinker, duel
    from .model import load, player

    torch.set_num_threads(1)
    path, playouts, oracle, rival, n, deals, seed = job
    agent = load(path)
    me = Thinker(agent, playouts, oracle) if playouts else player(agent)
    return job[1:5], duel(me, HARD if rival == "hard" else player(agent), n, deals, seed)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("agent")
    ap.add_argument("--players", type=int, nargs="+", default=[2, 4])
    ap.add_argument("--playouts", type=int, nargs="+", default=[256])
    ap.add_argument("--rivals", nargs="+", default=["self", "hard"])
    ap.add_argument("--deals", type=int, default=800)
    ap.add_argument("--jobs", type=int, default=30)
    a = ap.parse_args()
    from .board import merge

    keys = [(p, o, r, n) for n in a.players for r in a.rivals for p, o in [(0, False), *((b, False) for b in a.playouts), (a.playouts[0], True)]]
    jobs = [(a.agent, *k, 8, 900_000_000 + c * 8 * 7919) for c in range(a.deals // 8) for k in keys]
    groups = {}
    with ProcessPoolExecutor(a.jobs) as pool:
        for k, r in pool.map(one, jobs):
            groups.setdefault(k, []).append(r)
    for (p, o, r, n), rows in groups.items():
        m = merge(rows)
        print(f"{n} players, against {r:<5} {'agent alone' if not p else f'search {p}' + (' seeing hidden cards' if o else ''):<34} {100 * m['win']:.1f} % [{100 * m['low']:.1f} ; {100 * m['high']:.1f}]", flush=True)
