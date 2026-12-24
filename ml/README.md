# Reinforcement learning on SHIELD

An agent learns SHIELD by playing: 2 to 8 players, hidden shields, and one winner. Trained weights run in the browser
as the "AI" opponent.

## The problem

- **Hidden information.** Shields are face down, including one's own when an attacker replaced it. The agent only gets
  what a player at the table may know (`observe` in `engine/shield.cpp`): 36 numbers on itself and the cards left,
  16 on each opponent.
- **20 actions**, illegal ones masked: attack or re-shield one of up to 7 opponents, charge, change one's own shield,
  replace one's life, accept or decline a life, pass.
- **Reward** at the end only: +1 for the winner, -1/(n-1) for the others, given when they are eliminated. No discount.

## The method

- `engine/shield.cpp`: the game rules again, in C++, with the game's own bots. `tests/test_parity.py` replays games of
  the TypeScript engine and compares every state (cards, piles, random generator) and every choice of the bots.
- `shield_rl/ppo.py`: PPO in self-play. Each game mixes the current policy with itself, with its past versions (more
  often those it loses to) or with the built-in bots. Seats take turns, so advantages are computed seat by seat.
- `shield_rl/model.py`: opponents go through one shared encoder; their order changes nothing.
- `search` in the engine: a Monte Carlo player without learning, as a reference. It deals the hidden cards at random and
  plays each candidate move to the end with the hard bot.
- `shield_rl/evaluate.py`: same deals for everyone, every seat in turn, 95 % intervals over deals.

## Run it

```sh
cd ml && export PYTHONPATH=.          # needs g++, Python 3.11+, numpy, torch, pytest
python -m pytest -q tests                            # parity with the game, then the learning code
python -m shield_rl.evaluate hard normal             # one pairing
python -m shield_rl.ppo --name try --ranks 8 --envs 2048 --batch 8192 --steps 2e7
python -m shield_rl.board --out results/try try=runs/try/last.pt
python -m shield_rl.export runs/try/last.pt ../apps/web/public/ai/agent.bin ../packages/engine/test/agent.json
```

`eco/` holds the scripts used on the compute server: main runs, then best responses (how exploitable is the agent?) and
ablations (without the league, without the computed odds).

## Known limits

- In the game a player may replace their life during someone else's turn. The training engine can replay it, but the
  agent only decides on its own turn.
- With more than two players, self-play has no guarantee of reaching an equilibrium. That is why exploitability is
  measured by training an opponent against the frozen agent. It gives a lower bound.
