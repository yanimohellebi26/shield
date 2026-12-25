"""Draws the training curve of docs/RAPPORT_RL.md from the logs of its runs. Needs matplotlib, which nothing else here uses.

usage: python -m shield_rl.figures ../docs/figures/courbe-table.png results/curves/table*.jsonl
"""
import json
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.patheffects as effects
import matplotlib.pyplot as plt
import numpy as np

INK, MUTED, GRID, LINE = "#191919", "#666666", "#e7e7e7", "#257de0"
WINDOW = 10  # evaluations averaged by the line; one evaluation is about 6,000 games


def curve(out: str, logs: list[str]) -> None:
    runs = [[json.loads(line) for line in open(log)] for log in logs]
    length = min(len(run) for run in runs)
    steps = np.array([r["steps"] for r in runs[0][:length]]) / 1e6
    plt.rcParams.update({"font.family": "sans-serif", "font.size": 10, "text.color": INK, "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": MUTED})
    fig, axes = plt.subplots(1, 3, figsize=(10, 3.4), sharey=True, dpi=160)
    for ax, n in zip(axes, (2, 4, 8)):
        smooth = [np.convolve([100 * r[f"hard{n}"] for r in run[:length]], np.ones(WINDOW) / WINDOW, "valid") for run in runs]
        for y in smooth:
            ax.plot(steps[WINDOW - 1 :], y, color=LINE, lw=1, alpha=0.35)
        mean = np.mean(smooth, axis=0)
        ax.plot(steps[WINDOW - 1 :], mean, color=LINE, lw=2, solid_capstyle="round")
        ax.scatter(steps[-1], mean[-1], s=45, color=LINE, edgecolors="white", linewidths=2, zorder=3)
        ax.annotate(f"{mean[-1]:.1f} %".replace(".", ","), (steps[-1], mean[-1]), (0, 26), textcoords="offset points", ha="right", weight="bold", path_effects=[effects.withStroke(linewidth=4, foreground="white")])
        ax.set_title(f"{n} joueurs (joueur moyen : {100 / n:g} %)".replace(".", ","), loc="left", fontsize=10.5)
        ax.set_xlim(0, 1040)
        ax.set_xticks([0, 250, 500, 750, 1000])
        ax.set_ylim(45, 70)
        ax.grid(axis="y", color=GRID, lw=1)
        ax.set_axisbelow(True)
        ax.tick_params(length=0)
        for side in ("top", "right", "left"):
            ax.spines[side].set_visible(False)
        ax.spines["bottom"].set_color("#c2c2c2")
    axes[0].set_ylabel("Parties gagnées contre hard (%)")
    axes[1].set_xlabel("Décisions jouées pendant l'entraînement (millions)")
    fig.tight_layout()
    fig.savefig(out)


if __name__ == "__main__":
    curve(sys.argv[1], sys.argv[2:])
