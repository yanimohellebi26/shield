"""Actor and critic. One policy for every table size: opponents share an encoder, so their order carries no weight."""
from __future__ import annotations

import numpy as np
import torch
from torch import nn

from .engine import GLOBAL, NOPP, OBS, OPP


def mlp(*sizes: int) -> nn.Sequential:
    layers: list[nn.Module] = []
    for a, b in zip(sizes, sizes[1:]):
        layers += [nn.Linear(a, b), nn.ReLU()]
    return nn.Sequential(*layers)


class Table(nn.Module):
    """Reads the table: one vector per opponent, one for the whole situation."""

    def __init__(self, width: int):
        super().__init__()
        self.each = mlp(GLOBAL + OPP, width, width)
        self.all = mlp(GLOBAL + 2 * width, 2 * width, 2 * width)

    def forward(self, obs: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        me = obs[:, :GLOBAL]
        foes = obs[:, GLOBAL:].reshape(-1, NOPP, OPP)
        here = foes[:, :, :1]
        e = self.each(torch.cat([me.unsqueeze(1).expand(-1, NOPP, -1), foes], 2)) * here
        mean = e.sum(1) / here.sum(1).clamp(min=1)
        return e, self.all(torch.cat([me, mean, e.amax(1)], 1))


class Agent(nn.Module):
    def __init__(self, width: int = 128, blind: bool = False):
        super().__init__()
        self.width, self.blind = width, blind
        # Ablation: hide the computed odds, leaving only the raw facts of the table.
        eyes = torch.ones(OBS)
        if blind:
            eyes[GLOBAL:].reshape(NOPP, OPP)[:, 10:] = 0
        self.register_buffer("eyes", eyes, persistent=False)
        self.actor, self.critic = Table(width), Table(width)
        self.foe = nn.Sequential(nn.Linear(3 * width, width), nn.ReLU(), nn.Linear(width, 2))
        self.own = nn.Linear(2 * width, 6)
        self.value_head = nn.Linear(2 * width, 1)
        for head, gain in ((self.foe[2], 0.01), (self.own, 0.01), (self.value_head, 1.0)):
            nn.init.orthogonal_(head.weight, gain)
            nn.init.zeros_(head.bias)

    def logits(self, obs: torch.Tensor) -> torch.Tensor:
        """Raw scores of the 20 actions, in the order of engine.ACTIONS. Illegal ones are not masked here."""
        each, whole = self.actor(obs * self.eyes)
        foe = self.foe(torch.cat([each, whole.unsqueeze(1).expand(-1, NOPP, -1)], 2))
        return torch.cat([foe[:, :, 0], foe[:, :, 1], self.own(whole)], 1)

    def policy(self, obs: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        """Log-probabilities; illegal actions get -1e9 before the softmax, so they are never drawn and carry no gradient."""
        return torch.log_softmax(self.logits(obs).masked_fill(~mask, -1e9), 1)

    def value(self, obs: torch.Tensor) -> torch.Tensor:
        """Expected reward: +1 for a win, -1/(n-1) for a loss."""
        return self.value_head(self.critic(obs * self.eyes)[1]).squeeze(1)


def player(agent: Agent, greedy: bool = True, device: str = "cpu"):
    """The agent as a function (obs, mask) -> actions, for evaluate.duel."""

    @torch.no_grad()
    def play(obs: np.ndarray, mask: np.ndarray) -> np.ndarray:
        logp = agent.policy(torch.from_numpy(obs).to(device), torch.from_numpy(mask).to(device).bool())
        a = logp.argmax(1) if greedy else torch.multinomial(logp.exp(), 1).squeeze(1)
        return a.cpu().numpy().astype(np.int32)

    return play


def actor_weights(agent: Agent) -> np.ndarray:
    """The actor's weights, layer by layer, in the order read by the C++ engine and by the game."""
    a = agent.actor
    layers = [a.each[0], a.each[2], a.all[0], a.all[2], agent.foe[0], agent.foe[2], agent.own]
    return np.concatenate([x.detach().cpu().numpy().ravel() for l in layers for x in (l.weight, l.bias)]).astype(np.float32)


def load(path: str, device: str = "cpu") -> Agent:
    data = torch.load(path, map_location=device, weights_only=True)
    agent = Agent(data["width"], data.get("blind", False)).to(device)
    agent.load_state_dict(data["agent"])
    return agent.eval()


assert OBS == GLOBAL + OPP * NOPP
