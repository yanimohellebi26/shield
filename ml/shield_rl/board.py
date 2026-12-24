"""Results table: every player against three references, same deals for all, 95 % intervals.

usage: python -m shield_rl.board --out results name=runs/table/last.pt duel=runs/duel/last.pt
Runs one process per pairing; the built-in search is evaluated on fewer deals because it is slow.
"""
from __future__ import annotations

import argparse
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "1")


def one(job: tuple) -> dict:
    import torch

    from .engine import LEVELS, search_level
    from .evaluate import duel
    from .model import load, player

    torch.set_num_threads(1)
    name, path, other, other_path, n, deals, seed = job

    def make(who: str, file: str | None):
        if file:
            return player(load(file))
        return search_level(int(who.split(":")[1])) if who.startswith("search:") else LEVELS[who]

    r = duel(make(name, path), make(other, other_path), n, deals, seed)
    return {"player": name, "other": other, **r}


def merge(rows: list[dict]) -> dict:
    """Independent chunks of the same pairing: mean of the chunks, interval widths combined."""
    k = len(rows)
    win = sum(r["win"] for r in rows) / k
    half = sum(((r["high"] - r["low"]) / 2) ** 2 for r in rows) ** 0.5 / k
    return {**rows[0], "win": win, "low": win - half, "high": win + half, "games": sum(r["games"] for r in rows), "length": sum(r["length"] for r in rows) / k, "stopped": sum(r["stopped"] for r in rows)}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("agents", nargs="*", help="name=weights.pt")
    ap.add_argument("--out", default="results")
    ap.add_argument("--players", type=int, nargs="+", default=[2, 4, 8])
    ap.add_argument("--deals", type=int, default=10000)
    ap.add_argument("--search", type=int, nargs="*", default=[9, 12], help="log2 of the playouts per move")
    ap.add_argument("--search-deals", type=int, default=640)
    ap.add_argument("--jobs", type=int, default=os.cpu_count())
    a = ap.parse_args()
    files = dict(x.split("=", 1) for x in a.agents)
    names = ["random", "easy", "normal", "hard", *(f"search:{b}" for b in a.search), *files]
    references = ["normal", "hard", *files]
    jobs = []
    for n in a.players:
        for x in names:
            for y in references:
                if x == y:
                    continue
                slow = x.startswith("search")
                deals, chunk = (a.search_deals, 8) if slow else (a.deals, 1000)
                jobs += [(x, files.get(x), y, files.get(y), n, chunk, 900_000_000 + c * chunk * 7919) for c in range(deals // chunk)]
    with ProcessPoolExecutor(a.jobs) as pool:
        rows = list(pool.map(one, jobs))
    groups: dict[tuple, list[dict]] = {}
    for r in rows:
        groups.setdefault((r["players"], r["player"], r["other"]), []).append(r)
    table = [merge(g) for g in groups.values()]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "board.json").write_text(json.dumps(table, indent=1))
    text = ["# Results", "", "Share of games won by one player against a table of identical opponents. Every seat is played once per deal,",
            "all players get the same deals, and intervals are at 95 %.", ""]
    for n in a.players:
        text += [f"## {n} players (chance: {100 / n:.1f} %)", "", "| Player | " + " | ".join(f"against {y}" for y in references) + " |", "|---" * (len(references) + 1) + "|"]
        for x in names:
            cells = []
            for y in references:
                r = next((t for t in table if (t["players"], t["player"], t["other"]) == (n, x, y)), None)
                cells.append(f"{100 * r['win']:.1f} % [{100 * r['low']:.1f} ; {100 * r['high']:.1f}]" if r else "")
            text.append(f"| {x} | " + " | ".join(cells) + " |")
        text.append("")
    (out / "board.md").write_text("\n".join(text))
    print("\n".join(text))


if __name__ == "__main__":
    main()
