#!/bin/sh
# After night.sh: best responses that start from the agent itself, then two more seeds of the main agent.
# usage (on the server): PYTHON=... setsid nohup eco/seeds.sh <night.out to wait for> > seeds.out 2>&1 &
cd "$(dirname "$0")/.." || exit 1
export CUDA_VISIBLE_DEVICES= PYTHONPATH=. OMP_NUM_THREADS=1 PYTHONWARNINGS=ignore
running() { pgrep -u "$(id -u)" -f "[s]hield_rl.ppo --name $1 " > /dev/null; }
finish() { for r in "$@"; do while running "$r"; do sleep 60; done; echo "$(date +%T) $r: $(tail -n 1 "runs/$r/log.jsonl")"; done; }
[ -n "$1" ] && until tail -n 1 "$1" | grep -q " done$"; do sleep 120; done
common="--envs 5120 --horizon 64 --batch 16000 --every 25 --snapshot 25"

# An attacker that starts as a copy of its target is worth at least the target; small steps keep what it knows.
for s in 1 2; do
  eco/run.sh copy4-$s 20 2964$s $common --lo 4 --hi 4 --steps 3e8 --lr 2e-4 --seed $s --init runs/table/last.pt --against runs/table/last.pt
done
eco/run.sh copy2-1 20 29643 $common --lo 2 --hi 2 --steps 3e8 --lr 2e-4 --init runs/table/last.pt --against runs/table/last.pt
sleep 30; finish copy4-1 copy4-2 copy2-1

for s in 2 3; do eco/run.sh table-$s 32 2965$s --envs 5120 --horizon 64 --batch 16000 --every 25 --snapshot 50 --steps 1e9 --seed $s; done
sleep 30; finish table-2 table-3
echo "$(date +%T) done"
