"""The training engine must play exactly like the game. Needs the games written by tests/export_games.ts."""
import json
import os
import subprocess
from pathlib import Path

import numpy as np
import pytest

from shield_rl.engine import Games

ROOT = Path(__file__).resolve().parents[2]
COUNT = int(os.environ.get("PARITY_GAMES", 2000))


def fnv(values: np.ndarray) -> int:
    x = 2166136261
    for v in values.tolist():
        x = ((x ^ (v & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    return x - (1 << 32) if x >> 31 else x


def test_same_games_as_typescript():
    out = subprocess.run(["npx", "tsx", "ml/tests/export_games.ts", str(COUNT), "20261224"], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    env = Games(1, 2)
    states = 0
    for line in out.splitlines():
        g = json.loads(line)
        env.reset(0, g["n"], g["seed"])
        assert fnv(env.dump(0, g["n"])) == g["states"][0], ("deal", g["seed"])
        for k in range(len(g["moves"]) // 2):
            env.apply(0, g["moves"][2 * k], g["moves"][2 * k + 1])
            assert fnv(env.dump(0, g["n"])) == g["states"][k + 1], (g["seed"], g["n"], k, env.dump(0, g["n"]).tolist())
            states += 1
    print(f"{COUNT} games, {states} states identical")
    assert states > COUNT * 5
