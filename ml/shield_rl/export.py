"""Writes a trained agent for the game (packages/engine/src/ai/agent.ts) and positions to check it with.

usage: python -m shield_rl.export runs/table/last.pt ../apps/web/public/ai/agent.bin ../packages/engine/test/agent.json
"""
import json
import struct
import sys

import numpy as np
import torch

from .engine import LEVELS, Games
from .model import load


def weights(agent) -> bytes:
    assert not agent.blind, "the game always gives the whole observation"
    a = agent.actor
    layers = [a.each[0], a.each[2], a.all[0], a.all[2], agent.foe[0], agent.foe[2], agent.own]
    parts = [np.concatenate([l.weight.detach().numpy().ravel(), l.bias.detach().numpy()]) for l in layers]
    return b"SHLD" + struct.pack("<HH", 1, agent.width) + np.concatenate(parts).astype("<f2").tobytes()


def positions(agent, games: int = 60) -> list[dict]:
    """Games by seed and moves; for the position they lead to, the observation and the action probabilities."""
    rng = np.random.default_rng(5)
    out = []
    for g in range(games):
        n, seed = int(rng.integers(2, 9)), int(rng.integers(1, 2**31))
        env = Games(1, n, seed=g)
        env.reset(0, n, seed)
        moves, length = [], int(rng.integers(0, 12 * n))
        while True:
            env.look()
            if len(moves) >= length:
                break
            action = np.zeros(1, np.int32)
            env.bot(np.array([LEVELS["random"] if rng.random() < 0.3 else LEVELS["normal"]], np.int32), action)
            env.step(action, restart=False)
            if env.done[0]:
                break
            moves.append(int(action[0]))
        if env.done[0]:
            continue
        with torch.no_grad():
            p = agent.policy(torch.from_numpy(env.obs), torch.from_numpy(env.mask).bool()).exp()[0].numpy()
        out.append({"n": n, "seed": seed, "moves": moves, "obs": [round(float(x), 5) for x in env.obs[0]], "p": [round(float(x), 4) for x in p]})
    return out


if __name__ == "__main__":
    agent = load(sys.argv[1])
    data = weights(agent)
    open(sys.argv[2], "wb").write(data)
    checks = positions(agent)
    json.dump(checks, open(sys.argv[3], "w"), separators=(",", ":"))
    print(f"{len(data) / 1024:.0f} KB, {len(checks)} positions")
