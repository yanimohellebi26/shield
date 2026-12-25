# Jeu de données des parties (pour l'apprentissage par renforcement)

Chaque partie jouée par au moins un humain est enregistrée si les joueurs l'acceptent :

- **en ligne** : par le serveur, à la fin de la partie (ou à la fermeture de la table si elle n'est pas finie) ;
- **contre l'ordinateur** : le navigateur envoie la partie au serveur à la fin. Le serveur la **rejoue avec le moteur** avant de l'accepter, donc une partie truquée est refusée.

Les parties lancées avec `?autoplay` (tests) ne sont pas enregistrées.

## Noms et refus

- **Aucun nom n'est stocké.** Les noms saisis sont remplacés par `p0`, `p1`… avant l'envoi, puis de nouveau par le serveur, qui ne garde que les champs du format. Ils n'apparaissent pas non plus dans les journaux du serveur.
- **Le salon prévient les joueurs** par une case décochée au départ, « Enregistrer mes parties, sans mon nom, pour étudier le jeu et entraîner une IA ». Rien n'est enregistré tant qu'elle n'est pas cochée ; le choix est retenu par le navigateur.
- **En ligne, un seul refus suffit** pour que rien ne soit gardé de la table. Une page ancienne, qui n'affiche pas la case, compte comme un refus. Un refus en cours de partie efface ce qui était enregistré.
- Le test Playwright en ligne, qui peut viser la production, refuse l'enregistrement.

Les fichiers créés avant le 22 décembre 2026 peuvent contenir les noms saisis. `tools/strip-names.mjs` les retire : sans option il liste les fichiers concernés, avec `--write` il les réécrit (même jeton que ci-dessous).

## Où sont les fichiers

- Production : Vercel Blob, magasin privé `shield-games`, chemin `games/AAAA-MM-JJ/<id>.json`.
  Le serveur Render écrit avec la variable `BLOB_READ_WRITE_TOKEN`.
- Développement : `GAME_LOG_DIR=./dataset npm run server` écrit dans `./dataset/games/…`.

Télécharger tout le jeu de données :

```bash
BLOB_READ_WRITE_TOKEN=... node tools/download-games.mjs dataset
```

Le jeton se trouve sur Vercel : *Storage → shield-games → .env.local*.

## Format (`GameRecord`, `packages/engine/src/record.ts`)

```jsonc
{
  "v": 1,
  "id": "2026-11-09T14-17-22-455Z-peas5j",
  "source": "online",                 // ou "local"
  "startedAt": "…", "endedAt": "…",
  "level": "hard",                     // parties locales : "easy", "trained" (« Difficile ») ou "hard" (son remplaçant) ; absent = "normal"
  "seed": 123456789,                   // graine du moteur : la partie est reproductible
  "players": [{ "id": "p0", "name": "p0", "kind": "human" }, { "id": "p1", "name": "p1", "kind": "bot" }],
  "moves": [
    { "player": "p0", "cmd": { "type": "act", "action": { "type": "charge" } }, "by": "human", "ms": 5120 },
    { "player": "p1", "cmd": { "type": "act", "action": { "type": "attack", "target": "p0" } }, "by": "bot", "ms": 9800 }
  ],
  "winner": "p0",
  "finished": true
}
```

- `by` : `human` (choisi par une personne), `bot` (siège ordinateur), `auto` (le bot a joué à la place d'un humain absent ou trop lent). Pour imiter les humains, ne garder que `human`.
- `ms` : temps écoulé depuis le début de la partie.

## Rejouer une partie et obtenir les observations

Le moteur est déterministe : avec la même graine et les mêmes coups, on retrouve chaque état.
`viewFor(state, joueur)` donne exactement ce que ce joueur voyait (boucliers et charges cachés), c'est l'observation à utiliser pour l'apprentissage.

```ts
import { apply, createGame, legalCommands, viewFor, type GameRecord } from '@shield/engine';

function* transitions(rec: GameRecord) {
  let state = createGame({ players: rec.players, seed: rec.seed, rules: rec.rules });
  for (const m of rec.moves) {
    const observation = viewFor(state, m.player);
    const legal = legalCommands(state, m.player);
    const next = apply(state, m.player, m.cmd).state;
    yield { observation, legal, action: m.cmd, by: m.by, done: next.phase === 'over' };
    state = next;
  }
}
```

La récompense finale vaut par exemple +1 pour `winner`, -1 pour les autres. `replayRecord(rec)` vérifie qu'un fichier se rejoue sans erreur.

Le serveur refuse (400) un envoi dont un champ n'a pas la forme attendue (`apps/server/src/parseRecord.ts`) : dates ISO strictes, joueurs, règles connues, `by` cohérent avec `kind`, 2 000 coups au plus.

### Jokers (12 novembre 2026)

Les nouvelles parties enregistrent explicitement `rules.jokers`. Les enregistrements antérieurs qui ne contiennent pas cette option sont rejoués sans jokers, afin de conserver leur mélange initial. La valeur 20/0 est reconstruite en rejouant les révélations dans leur ordre ; aucun tirage aléatoire supplémentaire n’est nécessaire.
