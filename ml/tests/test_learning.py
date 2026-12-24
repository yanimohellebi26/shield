"""The parts of PPO that are easy to get wrong: advantages of interleaved seats, masking, opponent order."""
import numpy as np
import torch

from shield_rl.engine import GLOBAL, NACT, NOPP, OPP, Games
from shield_rl.model import Agent
from shield_rl.ppo import advantages


def test_advantages_follow_each_seat():
    # One game, two seats taking turns: 0, 1, 0, 1; seat 0 wins on the third move; then a new game starts.
    value = np.array([[0.1], [0.2], [0.3], [0.4]], np.float32)
    seat = np.array([[0], [1], [0], [1]])
    reward, gone = np.zeros((4, 1, 8), np.float32), np.zeros((4, 1, 8), np.uint8)
    reward[2, 0, :2], gone[2, 0, :2] = (1, -1), 1
    adv, known = advantages(value, reward, gone, seat, 0.5)
    assert known[:, 0].tolist() == [True, True, True, False]  # the new game's move has no outcome yet
    np.testing.assert_allclose(adv[2, 0], 1 - 0.3, atol=1e-6)
    np.testing.assert_allclose(adv[1, 0], -1 - 0.2, atol=1e-6)
    np.testing.assert_allclose(adv[0, 0], (0.3 - 0.1) + 0.5 * 0.7, atol=1e-6)


def test_monte_carlo_returns_with_lambda_one():
    """With lambda = 1, value + advantage is the final reward of that seat in that game."""
    rng = np.random.default_rng(0)
    env, T = Games(64, 2, 5, 3), 200
    seat, reward, gone = np.zeros((T, 64), int), np.zeros((T, 64, 8), np.float32), np.zeros((T, 64, 8), np.uint8)
    for t in range(T):
        env.look(False)
        seat[t] = env.seat
        env.step(np.array([rng.choice(np.flatnonzero(m)) for m in env.mask], np.int32))
        reward[t], gone[t] = env.reward, env.gone
    value = rng.normal(size=(T, 64)).astype(np.float32)
    adv, known = advantages(value, reward, gone, seat, 1.0)
    checked = 0
    for e in range(64):
        for t in range(T):
            end = next((u for u in range(t, T) if gone[u, e, seat[t, e]]), None)
            if end is not None:
                np.testing.assert_allclose(value[t, e] + adv[t, e], reward[end, e, seat[t, e]], atol=1e-4)
                checked += 1
    assert checked > 5000


def test_illegal_moves_and_opponent_order():
    env = Games(256, 5, 5, 7)
    env.step(np.full(256, 14, np.int32))
    env.look()
    torch.manual_seed(0)
    agent = Agent(32)
    for q in agent.parameters():
        torch.nn.init.normal_(q, 0, 0.2)
    obs, mask = torch.from_numpy(env.obs), torch.from_numpy(env.mask).bool()
    p = agent.policy(obs, mask).exp()
    assert p.shape == (256, NACT) and p[~mask].max() == 0
    # Swapping two opponents swaps their scores and changes nothing else.
    perm = [2, 1, 0, 3, 4, 5, 6]
    foes = obs[:, GLOBAL:].reshape(-1, NOPP, OPP)[:, perm].reshape(256, -1)
    x, y = agent.logits(obs), agent.logits(torch.cat([obs[:, :GLOBAL], foes], 1))
    torch.testing.assert_close(y[:, :7], x[:, :7][:, perm], atol=1e-4, rtol=1e-4)
    torch.testing.assert_close(y[:, 14:], x[:, 14:], atol=1e-4, rtol=1e-4)


def test_engine_plays_the_same_network():
    """The C++ copy of the actor, used by the guided search, gives the probabilities of the PyTorch one."""
    from shield_rl.engine import Net
    from shield_rl.model import actor_weights

    env = Games(300, 2, 8, 11)
    torch.manual_seed(1)
    agent = Agent(32)
    for q in agent.parameters():
        torch.nn.init.normal_(q, 0, 0.15)
    net = Net(actor_weights(agent), 32)
    for _ in range(25):
        env.look()
        p = agent.policy(torch.from_numpy(env.obs), torch.from_numpy(env.mask).bool()).exp().detach().numpy()
        _, prior, _ = env.guided(net, 0)
        np.testing.assert_allclose(prior, p, atol=2e-4)
        action = np.zeros(300, np.int32)
        env.bot(np.full(300, 3, np.int32), action)
        env.step(action)
    q, _, best = env.guided(net, 64)
    env.look()
    assert (env.mask[np.arange(300), best] == 1).all() and np.nanmax(q) <= 1
