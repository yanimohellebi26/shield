#!/bin/sh
# Everything after the two main runs, one stage after the other: ablations, best responses, results table.
# usage (on the server): PYTHON=... setsid nohup eco/night.sh > night.out 2>&1 &
cd "$(dirname "$0")/.." || exit 1
export CUDA_VISIBLE_DEVICES= PYTHONPATH=. OMP_NUM_THREADS=1 PYTHONWARNINGS=ignore
P=${PYTHON:-python}
running() { pgrep -u "$(id -u)" -f "[s]hield_rl.ppo --name $1 " > /dev/null; }
finish() { for r in "$@"; do while running "$r"; do sleep 60; done; echo "$(date +%T) $r: $(tail -n 1 "runs/$r/log.jsonl")"; done; }
board() { nice -n 19 $P -m shield_rl.board --jobs 56 "$@"; }
common="--envs 5120 --horizon 64 --batch 16000 --every 25 --snapshot 25"

finish duel table
board --out results/main table=runs/table/last.pt duel=runs/duel/last.pt --players 2
board --out results/main48 table=runs/table/last.pt --players 4 8

# How exploitable are they? A new agent learns only to beat the frozen one.
eco/run.sh answer2 20 29621 $common --lo 2 --hi 2 --steps 1.5e8 --against runs/table/last.pt
eco/run.sh answer2duel 20 29622 $common --lo 2 --hi 2 --steps 1.5e8 --against runs/duel/last.pt
eco/run.sh answer4 20 29623 $common --lo 4 --hi 4 --steps 1.5e8 --against runs/table/last.pt
sleep 30; finish answer2 answer2duel answer4

# Ablations at four players, two seeds each.
for s in 1 2; do
  eco/run.sh full-$s 20 29631 $common --lo 4 --hi 4 --steps 1.5e8 --seed $s
  eco/run.sh noleague-$s 20 29632 $common --lo 4 --hi 4 --steps 1.5e8 --seed $s --self-play 0.8 --league 0
  eco/run.sh noodds-$s 20 29633 $common --lo 4 --hi 4 --steps 1.5e8 --seed $s --blind
  sleep 30; finish full-$s noleague-$s noodds-$s
done
# The agents come first: after --players they would be read as numbers.
board $(for r in full noleague noodds; do for s in 1 2; do echo "$r$s=runs/$r-$s/last.pt"; done; done) --out results/ablation --search --players 4
echo "$(date +%T) done"
