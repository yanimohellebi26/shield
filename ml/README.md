# Reinforcement learning on SHIELD

An agent learns SHIELD by playing: 2 to 8 players, hidden shields, and one winner. Trained weights run in the browser
as the "Hard" level. In this file `hard` means the hand-written bot that held that place before, now only a reference and
the fallback when the weights cannot be downloaded.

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
cd ml && export PYTHONPATH=.          # needs g++ and Python 3.12+
pip install -r requirements.txt       # the versions used in CI (CPU build of PyTorch)
python -m pytest -q tests                            # parity with the game, then the learning code
python -m shield_rl.evaluate hard normal             # one pairing
python -m shield_rl.ppo --name try --ranks 8 --envs 2048 --batch 8192 --steps 2e7
python -m shield_rl.board --out results/try try=runs/try/last.pt
python -m shield_rl.pairs --out results/try.json try=runs/try/last.pt --pairs try:hard:4   # one gap, many deals
python -m shield_rl.export runs/try/last.pt ../apps/web/public/ai/agent.bin ../packages/engine/test/agent.json
```

The tables below come from `results/main` and `results/main48`, written by `shield_rl.board` with
`table=runs/table/last.pt duel=runs/duel/last.pt` (2 players) and `--players 4 8 table=runs/table/last.pt`.
The weights in `runs/` are not in the repository, except those of `table`, exported for the browser.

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

With more players, one player sits at a table of identical opponents. Share of games won by the player in the row:

**4 players** (an average player wins 25 %)

| Player | against normal | against hard | against table |
|---|---|---|---|
| random | 6.4 % [6.2 ; 6.6] | 7.5 % [7.2 ; 7.7] | 1.1 % [1.0 ; 1.2] |
| easy | 21.5 % [21.2 ; 21.9] | 19.7 % [19.3 ; 20.1] | 6.0 % [5.8 ; 6.2] |
| normal |  | 18.4 % [18.0 ; 18.7] | 9.0 % [8.7 ; 9.3] |
| hard | 37.6 % [37.2 ; 38.0] |  | 10.0 % [9.7 ; 10.3] |
| search:9 | 25.0 % [23.5 ; 26.5] | 63.8 % [61.8 ; 65.8] | 7.4 % [6.4 ; 8.3] |
| search:12 | 28.2 % [26.7 ; 29.6] | 72.9 % [71.1 ; 74.7] | 7.7 % [6.7 ; 8.7] |
| table | 40.0 % [39.5 ; 40.4] | 59.8 % [59.3 ; 60.3] |  |

**8 players** (an average player wins 12.5 %)

| Player | against normal | against hard | against table |
|---|---|---|---|
| random | 3.2 % [3.1 ; 3.3] | 6.8 % [6.6 ; 7.0] | 0.1 % [0.1 ; 0.2] |
| easy | 11.4 % [11.2 ; 11.6] | 14.5 % [14.3 ; 14.8] | 1.1 % [1.1 ; 1.2] |
| normal |  | 10.2 % [10.0 ; 10.4] | 2.0 % [1.9 ; 2.1] |
| hard | 28.2 % [27.9 ; 28.4] |  | 2.5 % [2.4 ; 2.6] |
| search:9 | 12.3 % [11.5 ; 13.1] | 55.5 % [54.2 ; 56.8] | 0.8 % [0.5 ; 1.0] |
| search:12 | 14.6 % [13.7 ; 15.5] | 63.9 % [62.5 ; 65.2] | 0.6 % [0.4 ; 0.9] |
| table | 28.0 % [27.8 ; 28.3] | 47.7 % [47.4 ; 48.1] |  |

- Alone among `hard` bots, `table` wins 59.8 % of four-player games and 47.7 % of eight-player games. Alone among `table`
  agents, `hard` wins 10.0 % and 2.5 %.
- `search:12` does better than `table` against tables of `hard` bots (72.9 % and 63.9 %), but it loses to tables of
  `table` agents (7.7 % and 0.6 %) and falls to about average against `normal`. Beating `hard` more often does not make it the stronger
  player overall.
- With 4 or 8 players, tables of `normal` bots are harder to beat than tables of `hard` bots, for `table` as for `search:12`.
  In duels the order is less clear. The cause has not been studied.

### How exploitable is it?

A best response is a new agent trained only to beat the frozen one. If it wins more than an average player, the frozen
agent has a weakness. `answer*` start from nothing (0.15 billion decisions), the others start as a copy of their target:
0.3 billion decisions for `copy*`, 1 billion for `long*`. Measured afterwards on 100,000 new deals per row
(`results/answers.json`, `results/attacks.json`):

| Attacker | Target | Players | Attacker wins | Average player |
|---|---|---|---|---|
| answer2 | table | 2 | 49.8 % [49.7 ; 50.0] | 50 % |
| copy2-1 | table | 2 | 49.9 % [49.8 ; 50.1] | 50 % |
| answer2duel | duel | 2 | 49.5 % [49.4 ; 49.6] | 50 % |
| answer4 | table | 4 | 20.4 % [20.2 ; 20.5] | 25 % |
| copy4-1 | table | 4 | 27.3 % [27.1 ; 27.4] | 25 % |
| copy4-2 | table | 4 | 27.2 % [27.0 ; 27.3] | 25 % |
| long4-1 | table | 4 | 28.4 % [28.3 ; 28.5] | 25 % |
| long4-2 | table | 4 | 28.4 % [28.3 ; 28.6] | 25 % |
| copy8-1 | table | 8 | 13.5 % [13.5 ; 13.6] | 12.5 % |

- In duels no attacker did better than even. This does not prove that none can: a best response trained this way only
  gives a lower bound.
- With 4 players `table` has a weakness: an attacker alone among three copies of it wins 28.4 % instead of 25 %, with two
  different seeds. With about three times fewer decisions the attackers won about 27.2 %: the gap still grows with the
  budget, so the real one may be larger.
- With 8 players the one attacker trained so far gains 1 point (13.5 % instead of 12.5 %). One seed, 0.3 billion decisions.
- `answer4` stays below an average player. It says nothing about `table`, only that this attacker did not learn enough. Starting
  from a copy of the target is what made the measure useful.
- The attackers pay for it elsewhere. Against three `hard` bots, `long4-1` and `long4-2` win 44.9 % and 45.4 %, where `table` wins
  59.4 %. Against seven, `copy8-1` wins 30.7 %, where `table` wins 47.6 %.
- `table` plays its most likely move, as in the game. When it draws its moves at random from its own probabilities, as
  in training, the results are the same within 0.4 points.

### Does it depend on the seed?

`table` was trained four more times with other seeds, 1 billion decisions each (`results/seeds.json`, 50,000 deals per
pairing). Share of games won alone against a table of identical opponents:

| Players | Opponents | table | table-2 | table-3 | table-4 | table-5 | Mean | Standard deviation |
|---|---|---|---|---|---|---|---|---|
| 2 | normal | 60.8 % | 60.9 % | 61.1 % | 60.4 % | 61.1 % | 60.9 % | 0.3 |
| 2 | hard | 59.5 % | 59.4 % | 59.5 % | 58.9 % | 59.9 % | 59.4 % | 0.4 |
| 4 | normal | 39.7 % | 38.5 % | 38.9 % | 39.4 % | 39.4 % | 39.2 % | 0.5 |
| 4 | hard | 59.4 % | 60.6 % | 60.0 % | 61.1 % | 61.6 % | 60.5 % | 0.9 |
| 8 | normal | 28.2 % | 28.1 % | 28.1 % | 28.2 % | 28.8 % | 28.3 % | 0.3 |
| 8 | hard | 47.6 % | 58.1 % | 49.0 % | 58.7 % | 53.9 % | 53.5 % | 5.1 |

- With 2 and 4 players the five runs agree within about 2 points, and so do they with 8 players against `normal`.
- With 8 players against `hard` they do not: 47.6 to 58.7 %. The agent beats that table in every run, but by how much
  depends on the run. `table`, the one in the game, is the lowest of the five there.
- In duels the five agents are even with each other (49.8 to 50.2 %). With more players, an agent alone among copies of
  another run always wins less than an average player: 21.2 to 23.8 % with 4 players (average 25 %), 5.9 to 12.1 % with 8
  (average 12.5 %). Each run seems to have learned a way to play that works best among its own kind. Why is not studied yet.

### Ablations

Four-player games only, 0.15 billion decisions, five seeds each (`results/ablations.json`, 20,000 deals per pairing). Mean
of the five seeds, lowest and highest in brackets; the last column averages over the five `full` agents, never an agent
against itself. An average player wins 25 %.

| Training | alone against 3 `hard` | alone against 3 `full` |
|---|---|---|
| full | 65.5 % (64.7 to 66.0) | 23.2 % (22.1 to 24.6) |
| without past versions (`noleague`) | 63.3 % (60.8 to 66.8) | 24.4 % (23.9 to 24.8) |
| without the computed odds (`noodds`) | 62.0 % (56.7 to 64.4) | 22.0 % (20.1 to 22.9) |

- The computed odds help against the `hard` bots: 3.5 points on average, and the best run without them stays below the worst
  run with them. Against trained agents the gap is 1.2 points and the runs overlap.
- The use of past versions is not shown. They bring 2.1 points on average against `hard`, but the best run without them beats
  every run with them. Against `full` agents, training without them does 1.2 points better.
- These are short trainings with 4 players. Nothing here says the same holds at 1 billion decisions.

### Why `table` is the one in the game

It was the first run, chosen before the other four existed. With 4 players the five are close as opponents: an agent from another
run wins 22.2 to 22.9 % on average among their copies. With 8 players `table-4` looks stronger (7.4 %, against 9.6 to 10.6 % for
the others). `table` stays for now because it is the only one whose exploitability was measured.

A report in French, with the training curve and what did not work, is in [`docs/RAPPORT_RL.md`](../docs/RAPPORT_RL.md).

## Known limits

- In the game a player may replace their life during someone else's turn. The training engine can replay it, but the
  agent only decides on its own turn.
- With more than two players, self-play has no guarantee of reaching an equilibrium. That is why exploitability is
  measured by training an opponent against the frozen agent. It gives a lower bound.
