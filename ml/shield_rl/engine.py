"""Python side of engine/shield.cpp: compiles it on first use, then drives many games at once."""
from __future__ import annotations

import ctypes as C
import hashlib
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np

SOURCE = Path(__file__).resolve().parents[1] / "engine" / "shield.cpp"
MAXP = 8
EASY, NORMAL, HARD, RANDOM = 0, 1, 2, 3
LEVELS = {"easy": EASY, "normal": NORMAL, "hard": HARD, "random": RANDOM}
ACTIONS = [f"attack{k}" for k in range(7)] + [f"shieldOther{k}" for k in range(7)]
ACTIONS += ["charge", "shieldSelf", "lifeSwap", "acceptLife", "declineLife", "pass"]


def search_level(playouts_log2: int) -> int:
    """Level number of the Monte Carlo search with 2**playouts_log2 playouts per move."""
    return 10 + playouts_log2


def _build() -> Path:
    tag = hashlib.sha256(SOURCE.read_bytes() + os.uname().nodename.encode()).hexdigest()[:16]
    folder = SOURCE.parent / "build"
    lib = folder / f"shield-{tag}.so"
    if not lib.exists():
        folder.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            out = Path(tmp) / "lib.so"
            subprocess.run(["g++", "-O3", "-march=native", "-fopenmp", "-shared", "-fPIC", "-std=c++17", str(SOURCE), "-o", str(out)], check=True)
            out.replace(lib)  # atomic: several processes may build at once
    return lib


_lib = C.CDLL(str(_build()))
_lib.sh_new.restype = C.c_void_p
_lib.sh_new.argtypes = [C.c_int, C.c_int, C.c_int, C.c_uint64]
_p = C.c_void_p
_lib.sh_free.argtypes = [_p]
_lib.sh_reset.argtypes = [_p, C.c_int, C.c_int, C.c_uint32]
_lib.sh_look.argtypes = [_p] * 5
_lib.sh_bot.argtypes = [_p] * 3
_lib.sh_step.argtypes = [_p] * 5 + [C.c_int]
_lib.sh_search.argtypes = [_p, C.c_int, C.c_int, _p, _p]
_lib.sh_dump.argtypes = [_p, C.c_int, _p]
_lib.sh_apply.argtypes = [_p, C.c_int, C.c_int, C.c_int]
_lib.sh_net.restype = C.c_void_p
_lib.sh_net.argtypes = [_p, C.c_int]
_lib.sh_net_free.argtypes = [_p]
_lib.sh_guided.argtypes = [_p, _p, _p, C.c_int, C.c_int, _p, _p, _p]

OBS = _lib.sh_obs()
NACT = _lib.sh_actions()
GLOBAL, OPP, NOPP = 36, 16, 7


class Net:
    """A copy of an agent's actor inside the C++ engine (weights from model.actor_weights)."""

    def __init__(self, weights: np.ndarray, width: int):
        weights = np.ascontiguousarray(weights, np.float32)
        self._h = _lib.sh_net(weights.ctypes.data, width)
        assert self._h, "network too wide for the engine"

    def __del__(self):
        if getattr(self, "_h", None):
            _lib.sh_net_free(self._h)
            self._h = None


class Games:
    """`count` games side by side, each with `lo` to `hi` players. The arrays are reused by every call."""

    def __init__(self, count: int, lo: int, hi: int | None = None, seed: int = 0):
        self.count = count
        self._h = _lib.sh_new(count, lo, hi or lo, seed)
        self.obs = np.zeros((count, OBS), np.float32)
        self.mask = np.zeros((count, NACT), np.uint8)
        self.seat = np.zeros(count, np.int32)
        self.players = np.zeros(count, np.int32)
        self.reward = np.zeros((count, MAXP), np.float32)
        self.gone = np.zeros((count, MAXP), np.uint8)
        self.done = np.zeros(count, np.int32)

    def __del__(self):
        if getattr(self, "_h", None):
            _lib.sh_free(self._h)
            self._h = None

    def reset(self, i: int, players: int, seed: int) -> None:
        _lib.sh_reset(self._h, i, players, seed)

    def look(self, observe: bool = True) -> None:
        """Observation, legal moves, acting seat and table size of every game."""
        obs = self.obs.ctypes.data if observe else None
        _lib.sh_look(self._h, obs, self.mask.ctypes.data, self.seat.ctypes.data, self.players.ctypes.data)

    def bot(self, level: np.ndarray, action: np.ndarray) -> None:
        """Writes the built-in players' moves into `action` where `level` >= 0."""
        assert level.dtype == action.dtype == np.int32
        _lib.sh_bot(self._h, level.ctypes.data, action.ctypes.data)

    def step(self, action: np.ndarray, restart: bool = True) -> None:
        assert action.dtype == np.int32
        _lib.sh_step(self._h, action.ctypes.data, self.reward.ctypes.data, self.gone.ctypes.data, self.done.ctypes.data, int(restart))

    def search(self, playouts: int, level: int = HARD) -> tuple[np.ndarray, np.ndarray]:
        q = np.full((self.count, NACT), np.nan)
        action = np.full(self.count, -1, np.int32)
        _lib.sh_search(self._h, playouts, level, q.ctypes.data, action.ctypes.data)
        return q, action

    def guided(self, net: Net, playouts: int, use: np.ndarray | None = None, oracle: bool = False) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Search guided by `net`: value of the moves tried, the network's own probabilities, chosen move."""
        q, prior = np.full((self.count, NACT), np.nan), np.zeros((self.count, NACT), np.float32)
        action = np.full(self.count, -1, np.int32)
        use = np.ones(self.count, np.uint8) if use is None else use.astype(np.uint8)
        _lib.sh_guided(self._h, net._h, use.ctypes.data, playouts, int(oracle), q.ctypes.data, prior.ctypes.data, action.ctypes.data)
        return q, prior, action

    def dump(self, i: int, players: int) -> np.ndarray:
        out = np.zeros(10 + 8 * players + 4, np.int32)
        _lib.sh_dump(self._h, i, out.ctypes.data)
        return out

    def apply(self, i: int, action: int, who: int = -1) -> None:
        _lib.sh_apply(self._h, i, action, who)
