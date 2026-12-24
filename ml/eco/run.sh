#!/bin/sh
# Starts a training run in the background on the compute server, CPU only and at the lowest priority.
# usage: eco/run.sh <name> <ranks> <port> [options of shield_rl.ppo]
cd "$(dirname "$0")/.." || exit 1
name=$1 ranks=$2 port=$3; shift 3
mkdir -p "runs/$name"
export CUDA_VISIBLE_DEVICES= PYTHONPATH=. OMP_NUM_THREADS=1 PYTHONWARNINGS=ignore
setsid nohup nice -n 19 "${PYTHON:-python}" -m shield_rl.ppo --name "$name" --ranks "$ranks" --port "$port" "$@" > "runs/$name/train.out" 2>&1 < /dev/null &
echo "$name started"
