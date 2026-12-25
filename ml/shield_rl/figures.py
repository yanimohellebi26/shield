"""Draws the training curve of docs/RAPPORT_RL.md from a run's log. Needs matplotlib, which nothing else here uses.

usage: python -m shield_rl.figures results/curves/table.jsonl ../docs/figures/courbe-table.png
"""
import json
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

INK, MUTED, GRID, LINE = "#191919", "#666666", "#e7e7e7", "#257de0"
WINDOW = 10  # evaluations averaged by the line; one evaluation is about 6,000 games


def curve(log: str, out: str) -> None:
    rows = [json.loads(line) for line in open(log)]
    steps = np.array([r["steps"] for r in rows]) / 1e6
    plt.rcParams.update({"font.family": "sans-serif", "font.size": 10, "text.color": INK, "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": MUTED})
    fig, axes = plt.subplots(1, 3, figsize=(10, 3.4), sharey=True, dpi=160)
    for ax, n in zip(axes, (2, 4, 8)):
        y = 100 * np.array([r[f"hard{n}"] for r in rows])
        mean = np.convolve(y, np.ones(WINDOW) / WINDOW, "valid")
        ax.scatter(steps, y, s=7, color=LINE, alpha=0.28, linewidths=0)
        ax.plot(steps[WINDOW - 1 :], mean, color=LINE, lw=2, solid_capstyle="round")
        ax.scatter(steps[-1], mean[-1], s=45, color=LINE, edgecolors="white", linewidths=2, zorder=3)
        ax.annotate(f"{mean[-1]:.1f} %".replace(".", ","), (steps[-1], mean[-1]), (-9, -16), textcoords="offset points", ha="right", weight="bold")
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
    curve(sys.argv[1], sys.argv[2])
