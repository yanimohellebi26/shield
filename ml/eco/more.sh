#!/bin/sh
# After seeds.sh: two more seeds of the main agent, attackers with a larger budget, ablations up to five seeds.
# usage (on the server): PYTHON=... setsid nohup eco/more.sh > more.out 2>&1 &
cd "$(dirname "$0")/.." || exit 1
export CUDA_VISIBLE_DEVICES= PYTHONPATH=. OMP_NUM_THREADS=1 PYTHONWARNINGS=ignore
running() { pgrep -u "$(id -u)" -f "[s]hield_rl.ppo --name $1 " > /dev/null; }
finish() { for r in "$@"; do while running "$r"; do sleep 60; done; echo "$(date +%T) $r: $(tail -n 1 "runs/$r/log.jsonl")"; done; }
common="--envs 5120 --horizon 64 --batch 16000 --every 25"

for s in 4 5; do eco/run.sh table-$s 32 2965$s $common --snapshot 50 --steps 1e9 --seed $s; done
sleep 30; finish table-4 table-5

# Does the gap found by copy4 (0.3 billion decisions) grow with the budget, and is there one with 8 players?
eco/run.sh long4-1 20 29661 $common --snapshot 25 --lo 4 --hi 4 --steps 1e9 --lr 2e-4 --seed 1 --init runs/table/last.pt --against runs/table/last.pt
eco/run.sh long4-2 20 29662 $common --snapshot 25 --lo 4 --hi 4 --steps 1e9 --lr 2e-4 --seed 2 --init runs/table/last.pt --against runs/table/last.pt
eco/run.sh copy8-1 20 29663 $common --snapshot 25 --lo 8 --hi 8 --steps 3e8 --lr 2e-4 --seed 1 --init runs/table/last.pt --against runs/table/last.pt
sleep 30; finish copy8-1 long4-1 long4-2

for s in 3 4 5; do
  eco/run.sh full-$s 20 29671 $common --snapshot 25 --lo 4 --hi 4 --steps 1.5e8 --seed $s
  eco/run.sh noleague-$s 20 29672 $common --snapshot 25 --lo 4 --hi 4 --steps 1.5e8 --seed $s --self-play 0.8 --league 0
  eco/run.sh noodds-$s 20 29673 $common --snapshot 25 --lo 4 --hi 4 --steps 1.5e8 --seed $s --blind
  sleep 30; finish full-$s noleague-$s noodds-$s
done
echo "$(date +%T) done"
