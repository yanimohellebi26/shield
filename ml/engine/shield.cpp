// SHIELD rules for training: a port of packages/engine (TypeScript), which stays the reference.
// Same seed + same commands = same game (tests/test_parity.py replays games recorded by the TypeScript engine).
// Also here: the three computer levels, the observation, a vectorised environment and a Monte Carlo search.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
#ifdef _OPENMP
#include <omp.h>
#endif

namespace {

constexpr int MAXP = 8, MAXC = 108, NACT = 20, GLOBAL = 36, OPP = 16, NOPP = 7, OBS = GLOBAL + OPP * NOPP;
constexpr int A_ATTACK = 0, A_OTHER = 7, A_CHARGE = 14, A_SELF = 15, A_SWAP = 16, A_ACCEPT = 17, A_DECLINE = 18, A_PASS = 19;
constexpr int MAX_COMMANDS = 400;  // a game longer than this is stopped and lost by everyone still in
enum Phase : int8_t { ACTION, OFFER, OVER };

struct Rng {  // splitmix64, for everything that is not the game's own shuffle
  uint64_t s;
  uint64_t next() {
    uint64_t z = (s += 0x9e3779b97f4a7c15ULL);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
    return z ^ (z >> 31);
  }
  double uniform() { return (next() >> 11) * (1.0 / 9007199254740992.0); }
  int below(int n) { return int((unsigned __int128)next() * n >> 64); }
};

double mulberry(uint32_t &s) {
  s += 0x6d2b79f5u;
  uint32_t t = s;
  t = (t ^ (t >> 15)) * (t | 1);
  t ^= t + (t ^ (t >> 7)) * (t | 61);
  return (t ^ (t >> 14)) / 4294967296.0;
}

struct Pile {
  uint8_t c[MAXC];
  int16_t n = 0;
  void push(int x) { c[n++] = uint8_t(x); }
  int pop() { return c[--n]; }
};
struct Hand {
  uint8_t c[MAXC];
  int16_t n = 0;
  void push(int x) { c[n++] = uint8_t(x); }
};

struct Player {
  uint8_t life[2];
  int8_t nlife = 0;
  int16_t hp = 0;
  int16_t shield = -1;
  bool revealed = false, seen = false, swapUsed = false, out = false;
  Hand charge;
};

inline bool isJoker(int c) { return c % 54 >= 52; }

struct Game {
  Player p[MAXP];
  Pile deck, discard;
  int8_t joker[4];  // rank of each joker: -1 until revealed, then 20 or 0
  int n = 0, current = 0, turn = 1, offer = -1, offerTo = -1, winner = -1, seq = 0, jokers = 0;
  Phase phase = ACTION;
  uint32_t rng = 0;

  int8_t &jr(int c) { return joker[(c / 54) * 2 + (c % 54 - 52)]; }
  int rank(int c) const { return isJoker(c) ? joker[(c / 54) * 2 + (c % 54 - 52)] : (c % 54) % 13 + 1; }
  void reveal(int c) {
    if (!isJoker(c) || jr(c) >= 0) return;
    jr(c) = jokers % 2 == 0 ? 20 : 0;
    jokers++;
  }
  void shuffle(Pile &d) {
    for (int i = d.n - 1; i > 0; i--) std::swap(d.c[i], d.c[int(std::floor(mulberry(rng) * (i + 1)))]);
  }
  int draw() {
    if (deck.n == 0) {
      if (discard.n == 0) return -1;
      deck = discard;
      shuffle(deck);
      discard.n = 0;
    }
    int c = deck.pop();
    if (isJoker(c)) jr(c) = -1;
    return c;
  }
  void start(int players, uint32_t seed) {
    *this = Game();
    n = players;
    rng = seed;
    std::memset(joker, -1, sizeof joker);
    const int copies = n <= 4 ? 1 : 2;
    for (int c = 0; c < 54 * copies; c++) deck.push(c);
    shuffle(deck);
    for (int i = 0; i < n; i++) {
      for (int k = 0; k < 2; k++) {
        int c = deck.pop();
        reveal(c);
        p[i].life[k] = uint8_t(c);
        p[i].hp += rank(c);
      }
      p[i].nlife = 2;
      p[i].shield = deck.pop();
    }
    current = int(std::floor(mulberry(rng) * n));
    if (n == 2) p[1 - current].hp += 3;
  }
  int actor() const { return phase == OFFER ? offerTo : current; }
  int alive() const {
    int k = 0;
    for (int i = 0; i < n; i++) k += !p[i].out;
    return k;
  }
  bool canDraw() const { return deck.n + discard.n > 0; }

  // Legal actions of the acting player. Opponents are relative seats: 0 is the next seat, dead or not.
  void legal(uint8_t *m) const {
    std::memset(m, 0, NACT);
    if (phase == OVER) return;
    if (phase == OFFER) {
      m[A_ACCEPT] = m[A_DECLINE] = 1;
      return;
    }
    const Player &me = p[current];
    const bool d = canDraw();
    if (d && !me.swapUsed && me.hp <= 5) m[A_SWAP] = 1;
    const bool attack = d || me.charge.n > 0;
    for (int k = 0; k < n - 1; k++) {
      if (p[(current + 1 + k) % n].out) continue;
      m[A_ATTACK + k] = attack;
      m[A_OTHER + k] = d;
    }
    m[A_CHARGE] = m[A_SELF] = d;
    m[A_PASS] = !attack;
  }

  void eliminate(int i) {
    Player &q = p[i];
    for (int k = 0; k < q.nlife; k++) reveal(q.life[k]);
    if (q.shield >= 0) reveal(q.shield);
    for (int k = 0; k < q.charge.n; k++) reveal(q.charge.c[k]);
    for (int k = 0; k < q.nlife; k++) discard.push(q.life[k]);
    if (q.shield >= 0) discard.push(q.shield);
    for (int k = 0; k < q.charge.n; k++) discard.push(q.charge.c[k]);
    q.nlife = 0;
    q.shield = -1;
    q.charge.n = 0;
    q.out = true;
  }
  void endTurn() {
    if (alive() <= 1) {
      phase = OVER;
      for (int i = 0; i < n; i++)
        if (!p[i].out) winner = i;
      return;
    }
    do current = (current + 1) % n;
    while (p[current].out);
    turn++;
    phase = ACTION;
  }
  void setLife(Player &me, int c) {
    for (int k = 0; k < me.nlife; k++) discard.push(me.life[k]);
    me.life[0] = uint8_t(c);
    me.nlife = 1;
    me.hp = int16_t(rank(c));
  }
  void settle(int i) {
    if (p[i].hp > 0) return;
    eliminate(i);
    if (alive() <= 1 || p[current].out) endTurn();
  }
  // `who` only matters for a life replacement, legal on anyone's turn.
  void apply(int a, int who = -1) {
    if (who < 0) who = actor();
    seq++;
    Player &me = p[who];
    if (a == A_SWAP) {
      int c = draw();
      reveal(c);
      me.swapUsed = true;
      if (me.hp == 1) {
        phase = OFFER;
        offer = c;
        offerTo = who;
      } else {
        setLife(me, c);
      }
      settle(who);
      return;
    }
    if (a == A_ACCEPT || a == A_DECLINE) {
      if (a == A_ACCEPT) setLife(me, offer);
      else discard.push(offer);
      offer = offerTo = -1;
      phase = ACTION;
      settle(who);
      return;
    }
    if (a == A_CHARGE) {
      me.charge.push(draw());
    } else if (a == A_SELF || (a >= A_OTHER && a < A_CHARGE)) {
      Player &t = a == A_SELF ? me : p[(who + 1 + a - A_OTHER) % n];
      int c = draw();
      if (t.shield >= 0) {
        reveal(t.shield);
        discard.push(t.shield);
      }
      t.shield = int16_t(c);
      t.revealed = false;
      t.seen = true;
    } else if (a < A_OTHER) {
      const int ti = (who + 1 + a) % n;
      Player &t = p[ti];
      int c = draw(), total = 0;
      if (c >= 0) {
        reveal(c);
        total += rank(c);
      }
      for (int k = 0; k < me.charge.n; k++) {
        reveal(me.charge.c[k]);
        total += rank(me.charge.c[k]);
      }
      reveal(t.shield);
      t.revealed = true;
      const int damage = std::max(0, total - rank(t.shield));
      t.hp = int16_t(t.hp - damage);
      if (c >= 0) discard.push(c);
      for (int k = 0; k < me.charge.n; k++) discard.push(me.charge.c[k]);
      me.charge.n = 0;
      if (t.hp <= 0) {
        eliminate(ti);
      } else if (damage > 0 && t.charge.n > 0) {
        for (int k = 0; k < t.charge.n; k++) reveal(t.charge.c[k]);
        for (int k = 0; k < t.charge.n; k++) discard.push(t.charge.c[k]);
        t.charge.n = 0;
      }
    }
    endTurn();
  }
};

// ---------------------------------------------------------------------------------- public information

struct Odds {
  double pierce = 0, kill = 0, damage = 0;
};

// What the acting player may know: unseen cards and the exact odds of any attack (src/odds.ts).
struct Knowledge {
  const Game &g;
  int me, unseen = 0, nextJoker;
  double one[21] = {0};
  std::vector<std::vector<double>> sums;  // sums[k]: distribution of the total of k unseen cards

  Knowledge(const Game &game, int viewer) : g(game), me(viewer) {
    bool seen[MAXC] = {false};
    for (int i = 0; i < g.discard.n; i++) seen[g.discard.c[i]] = true;
    for (int i = 0; i < g.n; i++) {
      for (int k = 0; k < g.p[i].nlife; k++) seen[g.p[i].life[k]] = true;
      if (g.p[i].shield >= 0 && visible(i)) seen[g.p[i].shield] = true;
    }
    nextJoker = g.jokers % 2 ? 0 : 20;
    const int total = g.n <= 4 ? 54 : 108;
    for (int c = 0; c < total; c++) {
      if (seen[c]) continue;
      unseen++;
      one[isJoker(c) ? nextJoker : (c % 54) % 13 + 1] += 1;
    }
    for (double &w : one) w /= std::max(1, unseen);
    sums.push_back({1.0});
  }
  bool visible(int i) const { return g.p[i].revealed || (i == me && g.p[i].seen); }
  // Shield value as far as the viewer knows: -1 hidden, -2 own joker not revealed yet.
  int shield(int i) const {
    if (!visible(i)) return -1;
    int r = g.rank(g.p[i].shield);
    return r < 0 ? -2 : r;
  }
  double estimate(int i) const {
    int s = shield(i);
    return s == -1 ? 7 : s == -2 ? 10 : s;
  }
  const std::vector<double> &total(int k) {
    while (int(sums.size()) <= k) {
      const std::vector<double> &a = sums.back();
      std::vector<double> b(a.size() + 20, 0.0);
      for (size_t x = 0; x < a.size(); x++)
        if (a[x] > 0)
          for (int v = 0; v <= 20; v++)
            if (one[v] > 0) b[x + v] += a[x] * one[v];
      sums.push_back(std::move(b));
    }
    return sums[k];
  }
  Odds odds(int from, int to) {
    Odds o;
    if (unseen == 0) return o;
    const std::vector<double> &a = total(g.p[from].charge.n + (g.canDraw() ? 1 : 0));
    const int s = shield(to), hp = g.p[to].hp;
    for (int v = 0; v <= 20; v++) {
      const double q = s >= 0 ? (v == s ? 1.0 : 0.0) : one[v];
      if (q == 0) continue;
      for (size_t x = v + 1; x < a.size(); x++) {
        const double w = a[x] * q;
        o.pierce += w;
        o.damage += w * (double(x) - v);
        if (int(x) - v >= hp) o.kill += w;
      }
    }
    return o;
  }
};

// ------------------------------------------------------------------------------ the game's own computer

enum Level { EASY, NORMAL, HARD, RANDOM };

template <class R> int botMove(const Game &g, int level, R random) {
  uint8_t m[NACT];
  g.legal(m);
  const int me = g.actor();
  if (level == RANDOM) {
    int k = 0, pick = -1;
    for (int a = 0; a < NACT; a++)
      if (m[a] && random() * ++k < 1) pick = a;
    return pick;
  }
  if (g.phase == OFFER) return g.rank(g.offer) > g.p[me].hp ? A_ACCEPT : A_DECLINE;
  if (m[A_SWAP] && (g.p[me].hp <= (level == HARD ? 2 : 3) || random() < (level == EASY ? 0.35 : 0.7))) return A_SWAP;
  Knowledge k(g, me);
  const double mine = k.estimate(me);
  const int charge = g.p[me].charge.n;
  int opponents = 0, threat = 0;
  for (int i = 0; i < g.n; i++)
    if (i != me && !g.p[i].out) {
      opponents++;
      threat += g.p[i].charge.n;
    }
  const double noise = level == EASY ? 9 : level == NORMAL ? 1.5 : 0.4;
  int best = -1;
  double top = -1e18;
  auto consider = [&](int a, double score) {
    score += random() * noise;
    if (score > top) {
      top = score;
      best = a;
    }
  };
  // Same order as legalCommands (seats from 0): attacks, charge, own shield, other shields.
  for (int t = 0; t < g.n; t++) {
    const int j = (t - me - 1 + g.n) % g.n;
    if (t == me || !m[A_ATTACK + j]) continue;
    if (level == HARD) {
      Odds o = k.odds(me, t);
      consider(A_ATTACK + j, -14 + o.damage + o.kill * 3.9 + o.pierce * g.p[t].charge.n * 6.1 + g.p[t].hp * 0.38);
    } else {
      const double dmg = std::max(0.0, 7.0 * (charge + 1) - k.estimate(t));
      consider(A_ATTACK + j, dmg + (dmg >= g.p[t].hp ? 8 : 0) + (26 - g.p[t].hp) * 0.08);
    }
  }
  if (m[A_CHARGE])
    consider(A_CHARGE, level == HARD ? 1.35 - charge * 0.62 - std::max(0.0, 7 - mine) * 0.79 - opponents * 0.24
                                     : 3.4 - charge * 1.5 - (mine < 7 ? 1.2 : 0) - (opponents >= 3 ? 0.6 : 0));
  if (m[A_SELF])
    consider(A_SELF, level == HARD ? (7 - mine) * 0.64 + (mine < 7 ? (charge + threat * 0.5) * 1.47 : 0) - 0.19
                                   : (7 - mine) * 0.9 + (g.p[me].hp < 8 ? 1 : 0) + (mine < 7 ? charge * 0.8 : 0));
  for (int t = 0; t < g.n; t++) {
    const int j = (t - me - 1 + g.n) % g.n;
    if (t == me || !m[A_OTHER + j]) continue;
    consider(A_OTHER + j, k.shield(t) == -1 ? -1 : (k.estimate(t) - 7) * (level == HARD ? 1.41 : 0.8));
  }
  if (m[A_PASS]) consider(A_PASS, -5);
  return best;
}

// ----------------------------------------------------------------------------------------- observation

// Everything here comes from the acting player's view (packages/engine/src/view.ts): no hidden card.
void observe(const Game &g, float *o) {
  std::memset(o, 0, OBS * sizeof(float));
  const int me = g.actor();
  Knowledge k(g, me);
  const Player &p = g.p[me];
  const int s = k.shield(me);
  o[0] = p.hp / 20.f;
  o[1] = p.hp <= 5;
  o[2] = p.hp == 1;
  o[3] = p.swapUsed;
  o[4] = s != -1;
  o[5] = (s == -2 ? k.nextJoker : std::max(0, s)) / 20.f;
  o[6] = p.revealed;
  o[7] = s == -2;
  o[8] = p.charge.n / 4.f;
  o[9] = p.charge.n == 0;
  o[10] = g.phase == OFFER;
  o[11] = g.phase == OFFER ? g.rank(g.offer) / 20.f : 0;
  o[12] = k.nextJoker == 20;
  o[13] = g.deck.n / 54.f;
  o[14] = g.discard.n / 54.f;
  o[15] = g.alive() / 8.f;
  o[16] = g.n / 8.f;
  o[17] = std::min(g.turn, 100) / 50.f;
  double mean = 0;
  for (int v = 0; v <= 20; v++) mean += v * k.one[v];
  for (int v = 1; v <= 13; v++) o[17 + v] = float(k.one[v]) * 4;
  o[31] = float(k.one[0] + k.one[20]) * 4;
  o[32] = float(mean) / 10;
  o[33] = k.unseen / 54.f;
  o[34] = g.n == 2;
  o[35] = g.n > 4;
  int order = 0;
  for (int j = 0; j < g.n - 1; j++) {
    const int t = (me + 1 + j) % g.n;
    const Player &q = g.p[t];
    if (q.out) continue;
    float *f = o + GLOBAL + j * OPP;
    const int st = k.shield(t);
    order++;
    f[0] = 1;
    f[1] = q.hp / 20.f;
    f[2] = q.hp <= 5;
    f[3] = q.swapUsed;
    f[4] = st != -1;
    f[5] = std::max(0, st) / 20.f;
    f[6] = q.charge.n / 4.f;
    f[7] = q.charge.n == 0;
    f[8] = order / 8.f;
    f[9] = order == 1;
    const Odds a = k.odds(me, t), b = k.odds(t, me);
    f[10] = float(a.pierce);
    f[11] = float(a.kill);
    f[12] = float(a.damage) / 10;
    f[13] = float(b.pierce);
    f[14] = float(b.kill);
    f[15] = float(b.damage) / 10;
  }
}

// ------------------------------------------------------------------------------------------ search

// A world the acting player cannot tell from the real one: hidden cards are dealt again.
Game imagine(const Game &g, Rng &r) {
  Game w = g;
  const int me = g.actor();
  Knowledge k(g, me);
  uint8_t hidden[MAXC];
  int n = 0;
  auto put = [&](int c) { hidden[n++] = uint8_t(c); };
  for (int i = 0; i < g.deck.n; i++) put(g.deck.c[i]);
  for (int i = 0; i < g.n; i++) {
    if (g.p[i].shield >= 0 && !k.visible(i)) put(g.p[i].shield);
    for (int j = 0; j < g.p[i].charge.n; j++) put(g.p[i].charge.c[j]);
  }
  for (int i = n - 1; i > 0; i--) std::swap(hidden[i], hidden[r.below(i + 1)]);
  auto take = [&]() {
    int c = hidden[--n];
    if (isJoker(c)) w.jr(c) = -1;
    return c;
  };
  for (int i = 0; i < g.n; i++) {
    if (g.p[i].shield >= 0 && !k.visible(i)) w.p[i].shield = int16_t(take());
    for (int j = 0; j < g.p[i].charge.n; j++) w.p[i].charge.c[j] = uint8_t(take());
  }
  for (int i = 0; i < g.deck.n; i++) w.deck.c[i] = uint8_t(take());
  w.rng = uint32_t(r.next());
  return w;
}

// Value of every legal action: play it, then let `level` bots finish the game, over imagined worlds.
// All actions share their worlds; half of the actions are dropped after each round (sequential halving).
int search(const Game &g, int budget, int level, Rng &r, double *q) {
  uint8_t m[NACT];
  g.legal(m);
  std::vector<int> live;
  for (int a = 0; a < NACT; a++) {
    if (q) q[a] = NAN;
    if (m[a]) live.push_back(a);
  }
  if (live.size() == 1) {
    if (q) q[live[0]] = 0;
    return live[0];
  }
  const int me = g.actor(), rounds = std::max(1, int(std::ceil(std::log2(double(live.size())))));
  double sum[NACT] = {0};
  int count[NACT] = {0};
  for (int round = 0; round < rounds && live.size() > 1; round++) {
    const int worlds = std::max(1, budget / int(rounds * live.size()));
    for (int i = 0; i < worlds; i++) {
      const Game w = imagine(g, r);
      const uint64_t luck = r.next();
      for (int a : live) {
        Game s = w;
        Rng rr{luck};
        s.apply(a);
        while (s.phase != OVER && !s.p[me].out && s.seq < g.seq + MAX_COMMANDS) s.apply(botMove(s, level, [&] { return rr.uniform(); }));
        sum[a] += s.winner == me;
        count[a]++;
      }
    }
    std::sort(live.begin(), live.end(), [&](int x, int y) { return sum[x] / count[x] > sum[y] / count[y]; });
    live.resize((live.size() + 1) / 2);
  }
  if (q)
    for (int a = 0; a < NACT; a++)
      if (count[a]) q[a] = sum[a] / count[a];
  return live[0];
}

// ------------------------------------------------------------------------- search guided by the network

// The actor of shield_rl/model.py, for playouts. Weights in the order of `actor_weights` (model.py), as float32.
struct Dense {
  int in = 0, out = 0;
  std::vector<float> w, b;  // w[i * out + j]: from input i to output j
  const float *read(const float *p, int i, int o) {
    in = i, out = o;
    w.resize(size_t(i) * o);
    for (int y = 0; y < o; y++)
      for (int x = 0; x < i; x++) w[size_t(x) * o + y] = *p++;
    b.assign(p, p + o);
    return p + o;
  }
  void run(const float *x, float *y, bool relu) const {
    std::memcpy(y, b.data(), out * sizeof(float));
    for (int i = 0; i < in; i++) {
      const float v = x[i];
      if (v == 0) continue;
      const float *k = &w[size_t(i) * out];
      for (int j = 0; j < out; j++) y[j] += v * k[j];
    }
    if (relu)
      for (int j = 0; j < out; j++) y[j] = std::max(0.f, y[j]);
  }
};
struct Net {
  static constexpr int MAXW = 512;
  int w = 0;
  Dense each0, each1, all0, all1, foe0, foe1, own;
  Net(const float *p, int width) : w(width) {
    p = each0.read(p, GLOBAL + OPP, w), p = each1.read(p, w, w);
    p = all0.read(p, GLOBAL + 2 * w, 2 * w), p = all1.read(p, 2 * w, 2 * w);
    p = foe0.read(p, 3 * w, w), p = foe1.read(p, w, 2), own.read(p, 2 * w, 6);
  }
  // Probabilities of the 20 actions for the acting player.
  void policy(const Game &g, const uint8_t *m, float *p) const {
    float o[OBS], x[GLOBAL + 3 * MAXW], h[2 * MAXW], e[NOPP][MAXW], z[2 * MAXW], y[NACT], two[2];
    observe(g, o);
    std::memcpy(x, o, GLOBAL * sizeof(float));
    float *mean = x + GLOBAL, *top = mean + w;
    std::fill(mean, mean + w, 0.f), std::fill(top, top + w, 0.f);
    int here = 0;
    for (int j = 0; j < NOPP; j++) {
      const float *f = o + GLOBAL + j * OPP;
      if (f[0] == 0) continue;
      here++;
      float in[GLOBAL + OPP];
      std::memcpy(in, o, GLOBAL * sizeof(float)), std::memcpy(in + GLOBAL, f, OPP * sizeof(float));
      each0.run(in, h, true), each1.run(h, e[j], true);
      for (int k = 0; k < w; k++) mean[k] += e[j][k], top[k] = std::max(top[k], e[j][k]);
    }
    for (int k = 0; k < w; k++) mean[k] /= std::max(1, here);
    all0.run(x, h, true), all1.run(h, z, true);
    own.run(z, y + 2 * NOPP, false);
    for (int j = 0; j < NOPP; j++) {
      y[j] = y[NOPP + j] = 0;
      if (o[GLOBAL + j * OPP] == 0) continue;
      float in[3 * MAXW];
      std::memcpy(in, e[j], w * sizeof(float)), std::memcpy(in + w, z, 2 * w * sizeof(float));
      foe0.run(in, h, true), foe1.run(h, two, false);
      y[j] = two[0], y[NOPP + j] = two[1];
    }
    float best = -1e30f, sum = 0;
    for (int a = 0; a < NACT; a++)
      if (m[a]) best = std::max(best, y[a]);
    for (int a = 0; a < NACT; a++) sum += p[a] = m[a] ? std::exp(y[a] - best) : 0;
    for (int a = 0; a < NACT; a++) p[a] /= sum;
  }
};
int pick(const float *p, double u) {
  int last = 0;
  for (int a = 0; a < NACT; a++) {
    if (p[a] <= 0) continue;
    last = a;
    if ((u -= p[a]) < 0) break;
  }
  return last;
}

// Like `search`, but the network plays every seat of the playouts and proposes the moves worth trying.
// `oracle` cheats: it sees the hidden shields and charges (not the order of the deck). Only a yardstick: how much is there to gain?
int guided(const Game &g, const Net &net, int budget, bool oracle, Rng &r, double *q, float *prior) {
  uint8_t m[NACT];
  float p[NACT];
  g.legal(m);
  net.policy(g, m, p);
  if (prior) std::copy(p, p + NACT, prior);
  std::vector<int> live;
  for (int a = 0; a < NACT; a++) {
    if (q) q[a] = NAN;
    if (m[a]) live.push_back(a);
  }
  std::sort(live.begin(), live.end(), [&](int x, int y) { return p[x] > p[y]; });
  size_t keep = 1;
  while (keep < live.size() && keep < 8 && p[live[keep]] > 0.003f) keep++;
  live.resize(keep);
  if (live.size() == 1) return live[0];
  const int me = g.actor(), rounds = std::max(1, int(std::ceil(std::log2(double(live.size())))));
  double sum[NACT] = {0};
  int count[NACT] = {0};
  for (int round = 0; round < rounds && live.size() > 1; round++) {
    const int worlds = std::max(1, budget / int(rounds * live.size()));
    for (int i = 0; i < worlds; i++) {
      Game w = oracle ? g : imagine(g, r);
      if (oracle) {
        for (int k = w.deck.n - 1; k > 0; k--) std::swap(w.deck.c[k], w.deck.c[r.below(k + 1)]);
        w.rng = uint32_t(r.next());
      }
      const uint64_t luck = r.next();
      for (int a : live) {
        Game s = w;
        Rng rr{luck};
        s.apply(a);
        while (s.phase != OVER && !s.p[me].out && s.seq < g.seq + MAX_COMMANDS) {
          uint8_t sm[NACT];
          float sp[NACT];
          s.legal(sm);
          net.policy(s, sm, sp);
          s.apply(pick(sp, rr.uniform()));
        }
        sum[a] += s.winner == me;
        count[a]++;
      }
    }
    std::sort(live.begin(), live.end(), [&](int x, int y) { return sum[x] / count[x] > sum[y] / count[y]; });
    live.resize((live.size() + 1) / 2);
  }
  if (q)
    for (int a = 0; a < NACT; a++)
      if (count[a]) q[a] = sum[a] / count[a];
  return live[0];
}

// ------------------------------------------------------------------------------------- vectorised games

struct Env {
  Game g;
  Rng r;
  bool out[MAXP];
};
struct Vec {
  std::vector<Env> e;
  int lo, hi;
  void fresh(Env &x) {
    x.g.start(lo + x.r.below(hi - lo + 1), uint32_t(x.r.next()));
    std::memset(x.out, 0, sizeof x.out);
  }
};

}  // namespace

extern "C" {

int sh_obs() { return OBS; }
int sh_actions() { return NACT; }

void *sh_new(int envs, int lo, int hi, uint64_t seed) {
  Vec *v = new Vec{std::vector<Env>(envs), lo, hi};
  for (int i = 0; i < envs; i++) {
    v->e[i].r = Rng{seed * 1000003ULL + uint64_t(i) * 0x9e3779b97f4a7c15ULL};
    v->fresh(v->e[i]);
  }
  return v;
}
void sh_free(void *h) { delete static_cast<Vec *>(h); }

// Restart environment i on a chosen game (common random numbers for evaluation).
void sh_reset(void *h, int i, int players, uint32_t seed) {
  Env &x = static_cast<Vec *>(h)->e[i];
  x.g.start(players, seed);
  std::memset(x.out, 0, sizeof x.out);
}

void sh_look(void *h, float *obs, uint8_t *mask, int32_t *seat, int32_t *players) {
  Vec *v = static_cast<Vec *>(h);
#pragma omp parallel for schedule(static)
  for (int i = 0; i < int(v->e.size()); i++) {
    const Game &g = v->e[i].g;
    if (obs) observe(g, obs + size_t(i) * OBS);
    if (mask) g.legal(mask + size_t(i) * NACT);
    seat[i] = g.actor();
    players[i] = g.n;
  }
}

// Fills act[i] with the move of a built-in player wherever level[i] >= 0. Levels: 0-3 bots; 10 + b: search with 2^b playouts.
void sh_bot(void *h, const int32_t *level, int32_t *act) {
  Vec *v = static_cast<Vec *>(h);
#pragma omp parallel for schedule(dynamic, 1)
  for (int i = 0; i < int(v->e.size()); i++) {
    Env &x = v->e[i];
    if (level[i] < 0 || x.g.phase == OVER) continue;
    act[i] = level[i] < 10 ? botMove(x.g, level[i], [&] { return x.r.uniform(); }) : search(x.g, 1 << (level[i] - 10), HARD, x.r, nullptr);
  }
}

// One move per environment. reward[i][s] and gone[i][s] are set when seat s leaves the game: +1 for the winner, -1/(n-1) otherwise.
// done[i] = 1 + winner (or 100 when stopped for length). With `restart`, finished games start again at once.
void sh_step(void *h, const int32_t *act, float *reward, uint8_t *gone, int32_t *done, int restart) {
  Vec *v = static_cast<Vec *>(h);
#pragma omp parallel for schedule(static)
  for (int i = 0; i < int(v->e.size()); i++) {
    Env &x = v->e[i];
    float *rw = reward + size_t(i) * MAXP;
    uint8_t *gn = gone + size_t(i) * MAXP;
    std::memset(rw, 0, MAXP * sizeof(float));
    std::memset(gn, 0, MAXP);
    done[i] = 0;
    if (x.g.phase == OVER || act[i] < 0) continue;
    x.g.apply(act[i]);
    const bool stop = x.g.phase != OVER && x.g.seq >= MAX_COMMANDS;
    for (int s = 0; s < x.g.n; s++) {
      if (x.out[s] || !(x.g.p[s].out || stop || x.g.phase == OVER)) continue;
      x.out[s] = true;
      gn[s] = 1;
      rw[s] = s == x.g.winner ? 1.f : -1.f / (x.g.n - 1);
    }
    if (x.g.phase == OVER || stop) {
      done[i] = stop ? 100 : 1 + x.g.winner;
      if (restart) v->fresh(x);
      else x.g.phase = OVER;
    }
  }
}

// Search values of the acting player in every environment (NAN = illegal), for teaching or analysis.
void sh_search(void *h, int budget, int level, double *q, int32_t *act) {
  Vec *v = static_cast<Vec *>(h);
#pragma omp parallel for schedule(dynamic, 1)
  for (int i = 0; i < int(v->e.size()); i++)
    if (v->e[i].g.phase != OVER) act[i] = search(v->e[i].g, budget, level, v->e[i].r, q + size_t(i) * NACT);
}

void *sh_net(const float *weights, int width) { return width <= Net::MAXW ? new Net(weights, width) : nullptr; }
void sh_net_free(void *net) { delete static_cast<Net *>(net); }

// The network's move probabilities, and the move and values found by the guided search where use[i] is set (budget 0: probabilities only).
void sh_guided(void *h, void *net, const uint8_t *use, int budget, int oracle, double *q, float *prior, int32_t *act) {
  Vec *v = static_cast<Vec *>(h);
  const Net &n = *static_cast<Net *>(net);
#pragma omp parallel for schedule(dynamic, 1)
  for (int i = 0; i < int(v->e.size()); i++) {
    const Game &g = v->e[i].g;
    if (!use[i] || g.phase == OVER) continue;
    if (budget > 0) {
      act[i] = guided(g, n, budget, oracle, v->e[i].r, q + size_t(i) * NACT, prior + size_t(i) * NACT);
    } else {
      uint8_t m[NACT];
      g.legal(m);
      n.policy(g, m, prior + size_t(i) * NACT);
    }
  }
}

// Parity with TypeScript: a summary of the whole state, and the bots' choice when their random number is always 0.5.
void sh_dump(void *h, int i, int32_t *o) {
  const Game &g = static_cast<Vec *>(h)->e[i].g;
  int k = 0;
  auto put = [&](int x) { o[k++] = x; };
  put(g.phase), put(g.phase == OVER ? g.winner : g.actor()), put(g.turn), put(g.seq), put(g.jokers), put(int32_t(g.rng));
  auto hash = [&](const uint8_t *c, int n) {
    uint32_t x = 2166136261u;
    for (int j = 0; j < n; j++) x = (x ^ c[j]) * 16777619u;
    return int32_t(x);
  };
  put(g.deck.n), put(hash(g.deck.c, g.deck.n)), put(g.discard.n), put(hash(g.discard.c, g.discard.n));
  for (int s = 0; s < g.n; s++) {
    const Player &p = g.p[s];
    put(p.hp), put(p.shield), put(p.shield >= 0 ? g.rank(p.shield) : -9), put(p.charge.n), put(hash(p.charge.c, p.charge.n));
    put(p.revealed), put(p.swapUsed), put(p.out);
  }
  put(-77);
  for (int l = 0; l < 3; l++) put(g.phase == OVER ? -1 : botMove(g, l, [] { return 0.5; }));
}
void sh_apply(void *h, int i, int a, int who) { static_cast<Vec *>(h)->e[i].g.apply(a, who); }
}
