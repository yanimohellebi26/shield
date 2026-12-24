"""Fair comparisons between players: same deals for everyone, every seat in turn, 95 % intervals."""
from __future__ import annotations

import argparse
import math
from typing import Callable, Sequence, Union

import numpy as np

from .engine import LEVELS, Games, search_level

# A player is a built-in level (int) or a function (obs, mask) -> actions.
Player = Union[int, Callable[[np.ndarray, np.ndarray], np.ndarray], "Thinker"]


class Thinker:
    """An agent that searches before each move, with its own network playing the playouts."""

    def __init__(self, agent, playouts: int, oracle: bool = False):
        from .engine import Net
        from .model import actor_weights

        self.net, self.playouts, self.oracle = Net(actor_weights(agent), agent.width), playouts, oracle


def interval(p: float, clusters: np.ndarray) -> tuple[float, float]:
    """95 % interval of a mean over independent deals (the seats of one deal are not independent)."""
    e = 1.96 * clusters.std(ddof=1) / math.sqrt(len(clusters))
    return p - e, p + e


def duel(player: Player, others: Sequence[Player] | Player, players: int, deals: int, seed: int = 900_000_000) -> dict:
    """`player` sits once in every seat of every deal; the other seats are filled with `others`."""
    others = list(others) if isinstance(others, (list, tuple)) else [others] * (players - 1)
    cast: list[Player] = [player, *others]
    n = deals * players
    env = Games(n, players, seed=seed)
    # who[game, seat] = index in cast
    who = np.zeros((n, players), np.int32)
    for d in range(deals):
        for k in range(players):
            i = d * players + k
            env.reset(i, players, (seed + d * 7919) & 0xFFFFFFFF)
            who[i] = [(s - k) % players for s in range(players)]
    learned = [k for k, c in enumerate(cast) if callable(c)]
    thinkers = [k for k, c in enumerate(cast) if isinstance(c, Thinker)]
    level_of = np.array([c if isinstance(c, int) else -1 for c in cast], np.int32)
    winner = np.zeros(n, np.int32)
    length = np.zeros(n, np.int32)
    rows = np.arange(n)
    live = np.ones(n, bool)
    while live.any():
        env.look(observe=bool(learned))
        actor = who[rows, np.clip(env.seat, 0, players - 1)]
        action = np.full(n, -1, np.int32)
        env.bot(np.where(live, level_of[actor], -1).astype(np.int32), action)
        for k in learned:
            i = np.flatnonzero(live & (actor == k))
            if len(i):
                action[i] = cast[k](env.obs[i], env.mask[i])  # type: ignore[operator]
        for k in thinkers:
            use = live & (actor == k)
            if use.any():
                c = cast[k]
                action[use] = env.guided(c.net, c.playouts, use, c.oracle)[2][use]  # type: ignore[union-attr]
        env.step(action, restart=False)
        length += live
        over = live & (env.done > 0)
        winner[over] = env.done[over]
        live &= ~over
    stopped = winner == 100
    won = np.where(stopped, 0, who[rows, np.where(stopped, 0, winner - 1)] == 0).astype(float)
    p = float(won.mean())
    lo, hi = interval(p, won.reshape(deals, players).mean(1))
    return {"win": p, "low": lo, "high": hi, "games": n, "players": players, "chance": 1 / players, "length": float(length.mean()), "stopped": int(stopped.sum())}


def show(name: str, r: dict) -> str:
    return f"{name:<34} {100 * r['win']:5.1f} % [{100 * r['low']:.1f} ; {100 * r['high']:.1f}]  chance {100 * r['chance']:.1f} %  {r['games']} games, {r['length']:.1f} moves"


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("player", help="easy, normal, hard, random or search:<log2 playouts>")
    ap.add_argument("other")
    ap.add_argument("--players", type=int, nargs="+", default=[2, 4])
    ap.add_argument("--deals", type=int, default=5000)
    a = ap.parse_args()
    parse = lambda s: search_level(int(s.split(":")[1])) if s.startswith("search:") else LEVELS[s]
    for n in a.players:
        print(show(f"{a.player} vs {n - 1} {a.other}", duel(parse(a.player), parse(a.other), n, a.deals)), flush=True)
