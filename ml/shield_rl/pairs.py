"""Chosen pairings on many deals, for gaps too small for the results table: 95 % intervals.

usage: python -m shield_rl.pairs --out results/answers.json --deals 100000 \
           table=runs/table/last.pt copy4-1=runs/copy4-1/last.pt --pairs copy4-1:table:4 copy4-1:table:4:sampled

A pairing is player:opponents:number of players. With `:sampled` the opponents draw each move from their own
probabilities, as they do during training; otherwise they play their most likely move, as in the game.
"""
from __future__ import annotations

import argparse
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from .board import merge  # also keeps each process on one thread

CHUNK = 1000
SEED = 3_000_000_000  # away from the deals of the training checks and of the results table


def one(job: tuple) -> dict:
    import torch

    from .engine import LEVELS
    from .evaluate import duel
    from .model import load, player

    torch.set_num_threads(1)
    name, path, other, other_path, n, sampled, seed = job
    torch.manual_seed(seed % 2**31)
    make = lambda who, file, greedy: player(load(file), greedy) if file else LEVELS[who]
    r = duel(make(name, path, True), make(other, other_path, not sampled), n, CHUNK, seed)
    return {"player": name, "other": other, "sampled": sampled, **r}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("agents", nargs="+", help="name=weights.pt")
    ap.add_argument("--pairs", nargs="+", required=True, help="player:opponents:players[:sampled]")
    ap.add_argument("--out", required=True)
    ap.add_argument("--deals", type=int, default=100_000)
    ap.add_argument("--jobs", type=int, default=os.cpu_count())
    a = ap.parse_args()
    files = dict(x.split("=", 1) for x in a.agents)
    jobs = []
    for pair in a.pairs:
        x, y, n, *mode = pair.split(":")
        jobs += [(x, files.get(x), y, files.get(y), int(n), mode == ["sampled"], SEED + c * CHUNK * 7919) for c in range(a.deals // CHUNK)]
    with ProcessPoolExecutor(a.jobs) as pool:
        rows = list(pool.map(one, jobs))
    chunks = a.deals // CHUNK
    table = [merge(rows[i : i + chunks]) for i in range(0, len(rows), chunks)]
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(table, indent=1))
    for r in table:
        print(f"{r['players']} players  {r['player']:<12} against {r['other']:<10} {'sampled' if r['sampled'] else '':<8} "
              f"{100 * r['win']:5.1f} % [{100 * r['low']:.1f} ; {100 * r['high']:.1f}]  {r['games']} games")


if __name__ == "__main__":
    main()
