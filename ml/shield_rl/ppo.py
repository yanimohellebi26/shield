"""PPO in self-play with a league, in one file.

Each game mixes three kinds of tables: the current policy in every seat, the current policy against its own
past versions (more often those it struggles with), and the current policy against the game's bots.
Only the moves of the current policy are learned from.

The network is small, so many one-core processes beat one process with many cores: each rank plays its own
games and the gradients are averaged (--ranks). --envs and --batch are totals over the ranks.

usage: python -m shield_rl.ppo --name first --steps 2e8
"""
from __future__ import annotations

import argparse
import copy
import json
import time
from pathlib import Path

import numpy as np
import torch
import torch.distributed as dist
from torch import nn

from .engine import HARD, MAXP, NACT, NORMAL, OBS, RANDOM, Games
from .evaluate import duel
from .model import Agent, load, player

RUNS = Path(__file__).resolve().parents[1] / "runs"
SLOTS = 4  # past versions met during one iteration
SELF = 0  # owner of a seat: SELF, 1..SLOTS = past version, -1-level = bot


def advantages(value, reward, gone, seat, lam: float):
    """GAE for interleaved seats, undiscounted. Everything is [time, env], except reward and gone: [time, env, seat].

    A move's successor is the next move of the same seat in the same game. The last move of a seat still playing
    when the rollout stops has no known successor: it is not trained on (`known` is False).
    """
    T, N = value.shape
    rows = np.arange(N)
    after = np.zeros((N, MAXP), np.float32)  # value of the seat's next move
    gae = np.zeros((N, MAXP), np.float32)
    gain = np.zeros((N, MAXP), np.float32)
    sure = np.zeros((N, MAXP), bool)
    adv, known = np.zeros((T, N), np.float32), np.zeros((T, N), bool)
    for t in range(T - 1, -1, -1):
        g = gone[t].astype(bool)
        after[g], gae[g], sure[g] = 0, 0, True
        gain[g] = reward[t][g]
        s = seat[t]
        delta = gain[rows, s] + after[rows, s] - value[t]
        adv[t] = delta + lam * gae[rows, s]
        known[t] = sure[rows, s]
        # Without a known future, the chain starts from this move's own value.
        gae[rows, s] = np.where(known[t], adv[t], 0)
        after[rows, s], gain[rows, s], sure[rows, s] = value[t], 0, True
    return adv, known


class League:
    def __init__(self, device: str):
        self.device, self.past, self.wins, self.played = device, [], [], []

    def add(self, agent: Agent):
        self.past.append(copy.deepcopy(agent).eval().requires_grad_(False))
        self.wins.append(1.0)
        self.played.append(2.0)

    def draw(self, rng: np.random.Generator) -> list[int]:
        lost = 1 - np.array(self.wins) / np.array(self.played)
        weight = lost**2 + 0.02
        weight[-1] += weight.sum() * 0.2
        return rng.choice(len(self.past), SLOTS, p=weight / weight.sum()).tolist()

    def record(self, k: int, share: float):
        """`share`: 0.5 = as good as the current policy, whatever the table size."""
        self.wins[k] = self.wins[k] * 0.98 + share
        self.played[k] = self.played[k] * 0.98 + 1


def cast(rng, players: np.ndarray, mix: tuple[float, float]) -> np.ndarray:
    """Who sits where in new games: owner[game, seat]."""
    n = len(players)
    owner = np.zeros((n, MAXP), np.int32)
    kind = rng.random(n)
    rival = np.where(kind < mix[0], 0, np.where(kind < mix[0] + mix[1], rng.integers(1, SLOTS + 1, n), -1 - rng.choice([HARD, NORMAL, RANDOM], n, p=[0.7, 0.2, 0.1])))
    theirs = rng.random((n, MAXP)) < 0.5
    # At least one seat for each side.
    a = rng.integers(0, players)
    b = (a + rng.integers(1, players)) % players
    rows = np.arange(n)
    theirs[rows, a], theirs[rows, b] = False, True
    return np.where(theirs, rival[:, None], owner).astype(np.int32)


def shared(x, op=dist.ReduceOp.SUM) -> np.ndarray:
    """Sum (or other reduction) of a small array over the ranks."""
    t = torch.as_tensor(np.asarray(x, np.float64)).clone()
    if dist.is_initialized():
        dist.all_reduce(t, op)
    return t.numpy()


def train(rank: int, a: argparse.Namespace) -> None:
    torch.set_num_threads(1 if a.ranks > 1 else a.threads or torch.get_num_threads())
    if a.ranks > 1:
        dist.init_process_group("gloo", init_method=f"tcp://127.0.0.1:{a.port}", rank=rank, world_size=a.ranks)
    out = RUNS / a.name
    out.mkdir(parents=True, exist_ok=True)
    if rank == 0:
        (out / "config.json").write_text(json.dumps(vars(a), indent=1))
        log = open(out / "log.jsonl", "a", buffering=1)
    torch.manual_seed(a.seed)  # same first weights everywhere
    common = np.random.default_rng(a.seed)  # same league draws everywhere
    rng = np.random.default_rng([a.seed, rank])
    dev = a.device
    agent = Agent(a.width, a.blind).to(dev)
    optim = torch.optim.Adam(agent.parameters(), lr=a.lr, eps=1e-5)
    start = 0
    if a.init:
        data = torch.load(a.init, map_location=dev, weights_only=True)
        agent.load_state_dict(data["agent"])
    league = League(dev)
    league.add(load(a.against, dev) if a.against else agent)
    if (out / "last.pt").exists():  # resume after an interruption
        data = torch.load(out / "last.pt", map_location=dev, weights_only=True)
        agent.load_state_dict(data["agent"])
        optim.load_state_dict(data["optim"])
        start = data["iteration"]
        for old in sorted(out.glob("past-*.pt")):
            league.add(agent)
            league.past[-1].load_state_dict(torch.load(old, map_location=dev, weights_only=True)["agent"])

    torch.manual_seed(a.seed + 7919 * (rank + 1) + start)
    N, T, B = a.envs // a.ranks, a.horizon, a.batch // a.ranks
    env = Games(N, a.lo, a.hi, a.seed + 1000 * start + 1_000_003 * rank)
    env.look()
    mix = (0.0, 1.0) if a.against else (a.self_play, a.league)
    owner = cast(rng, env.players, mix)
    rows = np.arange(N)
    pin = lambda x: torch.from_numpy(x).to(dev)
    obs, mask = np.zeros((T, N, OBS), np.float32), np.zeros((T, N, NACT), np.uint8)
    act, logp, val = np.zeros((T, N), np.int32), np.zeros((T, N), np.float32), np.zeros((T, N), np.float32)
    seat, mine = np.zeros((T, N), np.int32), np.zeros((T, N), bool)
    reward, gone = np.zeros((T, N, MAXP), np.float32), np.zeros((T, N, MAXP), np.uint8)
    total, clock = int(a.steps // (N * T * a.ranks)), time.time()
    weights = list(agent.parameters())

    for it in range(start, total):
        left = 1 - it / total
        for group in optim.param_groups:
            group["lr"] = a.lr * max(left, 0.05)
        entropy_weight = a.entropy * max(left, 0.1)
        slots = league.draw(common)
        tally = np.zeros((SLOTS + 1, 2))
        for t in range(T):
            who = owner[rows, env.seat]
            obs[t], mask[t], seat[t], mine[t] = env.obs, env.mask, env.seat, who == SELF
            action = np.zeros(N, np.int32)
            env.bot(np.where(who < 0, -1 - who, -1).astype(np.int32), action)
            with torch.no_grad():
                for k in range(SLOTS + 1):
                    i = np.flatnonzero(who == k)
                    if not len(i):
                        continue
                    o, m = pin(env.obs[i]), pin(env.mask[i]).bool()
                    net = agent if k == 0 else league.past[slots[k - 1]]
                    lp = net.policy(o, m)
                    pick = torch.multinomial(lp.exp(), 1)
                    action[i] = pick.squeeze(1).cpu().numpy()
                    if k == 0:
                        logp[t, i] = lp.gather(1, pick).squeeze(1).cpu().numpy()
                        val[t, i] = net.value(o).cpu().numpy()
            act[t] = action
            env.step(action)
            reward[t], gone[t] = env.reward, env.gone
            ended = np.flatnonzero(env.done)
            if len(ended):
                before = env.players[ended].copy()
                for i, w, n in zip(ended, env.done[ended], before):
                    foe = owner[i, :n][owner[i, :n] != SELF]
                    if len(foe) and foe[0] > 0 and w < 100:
                        # Chance-corrected: seats of each side weighted equally.
                        share = 1 / (n - len(foe)) if owner[i, w - 1] == SELF else 0
                        other = 1 / len(foe) if owner[i, w - 1] != SELF else 0
                        tally[foe[0]] += (share, share + other)
            env.look()
            if len(ended):
                owner[ended] = cast(rng, env.players[ended], mix)
        tally = shared(tally)
        for k in range(SLOTS):
            if tally[k + 1, 1] > 0:
                league.record(slots[k], tally[k + 1, 0] / tally[k + 1, 1])

        # Moves of other players break nothing: each seat has its own chain.
        adv, known = advantages(val, reward, gone, seat, a.lam)
        use = np.flatnonzero((mine & known).ravel())
        b_obs, b_mask = pin(obs.reshape(-1, OBS)[use]), pin(mask.reshape(-1, NACT)[use]).bool()
        b_act, b_logp = pin(act.ravel()[use]).long(), pin(logp.ravel()[use])
        b_adv = pin(adv.ravel()[use])
        b_ret = b_adv + pin(val.ravel()[use])
        count, first, second = shared([len(use), adv.ravel()[use].sum(), (adv.ravel()[use] ** 2).sum()])
        mean = first / count
        b_norm = (b_adv - mean) / ((second / count - mean**2) ** 0.5 + 1e-8)
        updates = max(1, int(shared(len(use), dist.ReduceOp.MIN)) // B)
        stats = []
        for _ in range(a.epochs):
            order = torch.randperm(len(use), device=dev)
            for j in range(updates):
                i = order[j * B : (j + 1) * B]
                lp = agent.policy(b_obs[i], b_mask[i])
                new = lp.gather(1, b_act[i, None]).squeeze(1)
                ratio = (new - b_logp[i]).exp()
                ad = b_norm[i]
                gain = torch.min(ad * ratio, ad * ratio.clamp(1 - a.clip, 1 + a.clip)).mean()
                entropy = -(lp.exp() * lp.clamp(min=-50)).sum(1).mean()
                error = ((agent.value(b_obs[i]) - b_ret[i]) ** 2).mean()
                loss = -gain + a.value_weight * error - entropy_weight * entropy
                optim.zero_grad(set_to_none=True)
                loss.backward()
                if a.ranks > 1:
                    flat = torch.cat([w.grad.ravel() for w in weights])
                    dist.all_reduce(flat)
                    flat /= a.ranks
                    at = 0
                    for w in weights:
                        w.grad.copy_(flat[at : at + w.numel()].view_as(w))
                        at += w.numel()
                nn.utils.clip_grad_norm_(agent.parameters(), 0.5)
                optim.step()
                with torch.no_grad():
                    kl = ((ratio - 1) - (new - b_logp[i])).mean()
                stats.append((error.item(), entropy.item(), kl.item()))
            if shared(stats[-1][2])[()] / a.ranks > a.max_kl:
                break
        done = it + 1
        if done % a.snapshot == 0 and not a.against:
            league.add(agent)
            if rank == 0:
                torch.save({"agent": agent.state_dict(), "width": a.width, "blind": a.blind}, out / f"past-{done:06d}.pt")
        if done % a.every == 0 or done == total:
            if rank == 0:
                torch.save({"agent": agent.state_dict(), "optim": optim.state_dict(), "width": a.width, "blind": a.blind, "iteration": done}, out / "last.pt")
            row = {"iteration": done, "steps": done * N * T * a.ranks, "seconds": round(time.time() - clock), "league": len(league.past)}
            e = shared(np.mean(stats, 0)) / a.ranks
            row |= {"value_error": round(e[0], 4), "entropy": round(e[1], 4), "kl": round(e[2], 4)}
            row["worst_past"] = round(min(w / p for w, p in zip(league.wins, league.played)), 3)
            for n in (2, 4, 8):
                if a.lo <= n <= a.hi:
                    r = duel(player(agent, device=dev), HARD, n, max(2, a.check // n // a.ranks), seed=800_000_000 + rank * 10_000_019)
                    row[f"hard{n}"] = round(float(shared(r["win"])) / a.ranks, 4)
            if a.against:
                for n in {a.lo, a.hi}:
                    r = duel(player(agent, device=dev), player(league.past[0], device=dev), n, max(2, a.check // n // a.ranks), seed=700_000_000 + rank * 10_000_019)
                    row[f"target{n}"] = round(float(shared(r["win"])) / a.ranks, 4)
            if rank == 0:
                log.write(json.dumps(row) + "\n")
                print(json.dumps(row), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add = p.add_argument
    add("--name", required=True)
    add("--steps", type=float, default=2e8, help="moves played, all seats included")
    add("--lo", type=int, default=2)
    add("--hi", type=int, default=8)
    add("--envs", type=int, default=4096)
    add("--horizon", type=int, default=128)
    add("--batch", type=int, default=16384)
    add("--epochs", type=int, default=4)
    add("--lr", type=float, default=5e-4)
    add("--clip", type=float, default=0.2)
    add("--lam", type=float, default=0.95)
    add("--entropy", type=float, default=0.02)
    add("--value-weight", type=float, default=0.5)
    add("--max-kl", type=float, default=0.03)
    add("--self-play", type=float, default=0.5)
    add("--league", type=float, default=0.3, help="the rest is played against the bots")
    add("--width", type=int, default=128)
    add("--snapshot", type=int, default=20)
    add("--every", type=int, default=10)
    add("--threads", type=int, default=0)
    add("--ranks", type=int, default=1)
    add("--port", type=int, default=29611)
    add("--check", type=int, default=6000, help="games per evaluation")
    add("--device", default="cpu")
    add("--init", default="")
    add("--against", default="", help="frozen agent to beat: trains its best response, to measure how exploitable it is")
    add("--blind", action="store_true", help="ablation: no computed odds in the observation")
    add("--seed", type=int, default=1)
    args = p.parse_args()
    if args.ranks > 1:
        torch.multiprocessing.spawn(train, (args,), args.ranks)
    else:
        train(0, args)
