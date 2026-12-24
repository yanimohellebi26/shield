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

## Results

Two agents: `duel` only learned two-player games (0.4 billion decisions), `table` learned 2 to 8 players (1 billion) and
is the one in the game. Share of games won by the player in the row, 95 % interval in brackets. Everyone gets the same deals,
in both seats; the average player wins 50 %.

| Player | against normal | against hard | against table | against duel |
|---|---|---|---|---|
| random | 11.0 % [10.6 ; 11.4] | 11.8 % [11.4 ; 12.3] | 8.7 % [8.4 ; 9.1] | 8.8 % [8.4 ; 9.1] |
| easy | 39.4 % [38.9 ; 40.0] | 36.8 % [36.2 ; 37.3] | 29.4 % [28.9 ; 30.0] | 29.2 % [28.7 ; 29.8] |
| normal |  | 46.4 % [46.0 ; 46.9] | 38.8 % [38.3 ; 39.3] | 38.7 % [38.2 ; 39.2] |
| hard | 53.4 % [53.0 ; 53.9] |  | 40.5 % [40.0 ; 41.1] | 40.1 % [39.6 ; 40.6] |
| search:9 | 53.8 % [51.6 ; 55.9] | 56.8 % [54.6 ; 59.0] | 36.4 % [34.1 ; 38.7] | 35.8 % [33.6 ; 38.0] |
| search:12 | 58.0 % [55.8 ; 60.2] | 61.4 % [59.2 ; 63.6] | 35.8 % [33.5 ; 38.0] | 35.5 % [33.3 ; 37.6] |
| table | 61.0 % [60.5 ; 61.6] | 59.4 % [58.9 ; 60.0] |  | 49.8 % [49.5 ; 50.2] |
| duel | 61.5 % [60.9 ; 62.0] | 59.9 % [59.4 ; 60.5] | 50.2 % [49.8 ; 50.5] |  |

- `table` beats the game's hard bot in 59.4 % of duels, without having been specialised in duels: against `duel` it is
  even (49.8 %, interval 49.5 to 50.2).
- It also beats `search:12`, the player that simulates games to the end before each move; the agent plays without simulating.
- SHIELD keeps a large part of luck: a player that moves at random still wins about one duel in nine against the hard
  bot. The gaps above are to be read on that scale.

<!-- 4-8 -->
Best responses (how much can an opponent trained only to beat it win?) and ablations are still running.

## Known limits

- In the game a player may replace their life during someone else's turn. The training engine can replay it, but the
  agent only decides on its own turn.
- With more than two players, self-play has no guarantee of reaching an equilibrium. That is why exploitability is
  measured by training an opponent against the frozen agent. It gives a lower bound.
