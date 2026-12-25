# Apprendre à jouer à SHIELD par renforcement

Rapport d'étape, 25 décembre 2026.

## 1. Question

SHIELD est un jeu de cartes de 2 à 8 joueurs, avec des boucliers cachés, une forte part de chance et un seul gagnant. On cherche à savoir :

1. si un agent qui n'apprend qu'en jouant dépasse les bots écrits à la main ;
2. s'il est facile à battre par un adversaire entraîné exprès contre lui ;
3. ce que chaque élément de la méthode apporte.

Le jeu garde beaucoup de hasard : un joueur qui choisit ses coups au hasard gagne encore 11,8 % des duels contre le bot `hard`. Les écarts ci-dessous se lisent à cette échelle.

## 2. Le problème

**État.** L'agent reçoit 148 nombres, tirés seulement de ce qu'un joueur assis à la table a le droit de savoir : 36 sur lui-même et sur les cartes restantes (points de vie, bouclier s'il est connu, taille de la charge, nombre de tours, répartition des valeurs encore inconnues), et 16 par adversaire, pour 7 adversaires au plus. Parmi ces 16, six sont calculés : les chances de percer, d'éliminer et les dégâts moyens d'une attaque, dans les deux sens.

**Actions.** 20 en tout : attaquer l'un des 7 adversaires possibles, changer le bouclier de l'un d'eux, charger une carte, changer son propre bouclier, remplacer sa vie, accepter ou refuser une carte de vie, passer. Les coups interdits reçoivent une probabilité nulle avant le tirage.

**Récompense.** Elle n'arrive qu'à la fin : +1 pour le gagnant, −1/(n−1) pour chacun des autres au moment de son élimination, sans décote. Aucune récompense intermédiaire n'est donnée pour les dégâts ou les boucliers.

**Difficultés.** L'information est cachée, y compris parfois son propre bouclier. À plus de deux joueurs, l'auto-jeu n'a pas de garantie de converger vers un équilibre.

## 3. La méthode

**Moteur.** Les règles sont réécrites en C++ pour jouer vite. Un test rejoue 2 000 parties du moteur TypeScript du jeu et compare chaque état : une différence arrête la CI.

**Apprentissage.** PPO en auto-jeu (`ml/shield_rl/ppo.py`). La moitié des tables ne réunit que la politique actuelle, 30 % l'opposent à ses anciennes versions, plus souvent à celles qui la battent, et 20 % aux bots du jeu. Les joueurs jouent à tour de rôle, donc l'avantage (GAE, λ = 0,95) est calculé siège par siège.

**Réseau.** Tous les adversaires passent par le même encodeur, puis leurs vecteurs sont résumés par une moyenne et un maximum. L'ordre des adversaires ne change donc rien et une seule politique sert de 2 à 8 joueurs. L'acteur compte environ 215 000 poids ; il tourne dans le navigateur.

**Entraînements.** `table` apprend de 2 à 8 joueurs : 1 milliard de décisions, 5 h 20 sur 40 processus d'un serveur, sans carte graphique. `duel` n'apprend qu'à 2 joueurs, sur 0,4 milliard de décisions.

**Évaluation.** Tous les joueurs reçoivent les mêmes donnes et occupent chaque siège à tour de rôle. Les intervalles sont à 95 % et calculés sur les donnes, car les sièges d'une même donne ne sont pas indépendants.

## 4. Résultats

### Contre les bots

Part des parties gagnées par `table`, seul à une table de bots identiques :

| Joueurs | Joueur moyen | contre `normal` | contre `hard` | parties par case |
|---|---|---|---|---|
| 2 | 50 % | 61,0 % [60,5 ; 61,6] | 59,4 % [58,9 ; 60,0] | 20 000 |
| 4 | 25 % | 40,0 % [39,5 ; 40,4] | 59,8 % [59,3 ; 60,3] | 40 000 |
| 8 | 12,5 % | 28,0 % [27,8 ; 28,3] | 47,7 % [47,4 ; 48,1] | 80 000 |

Dans l'autre sens, un `hard` seul parmi des agents `table` gagne 40,5 % des duels, 10,0 % des parties à 4 et 2,5 % des parties à 8. En duel, `table` fait jeu égal avec `duel`, l'agent spécialisé : 49,8 % [49,5 ; 50,2].

### Contre un joueur qui simule

`search:12` simule des fins de partie avant chaque coup, sans rien apprendre. En duel, il gagne 35,8 % [33,5 ; 38,0] contre `table`. À 4 joueurs, il exploite pourtant mieux une table de `hard` que l'agent : 72,9 % [71,1 ; 74,7] contre 59,8 %. Il s'effondre ensuite face à des agents `table`, avec 7,7 % [6,7 ; 8,7].

### L'agent est-il exploitable ?

On fige l'agent et on en entraîne un autre dans le seul but de le battre. S'il gagne plus qu'un joueur moyen, l'agent figé a une faiblesse. Les attaquants `copy` (0,3 milliard de décisions) et `long` (1 milliard) partent d'une copie de leur cible ; 100 000 donnes par ligne :

| Attaquant | Joueurs | Il gagne | Joueur moyen |
|---|---|---|---|
| `answer2`, parti de zéro | 2 | 49,8 % [49,7 ; 50,0] | 50 % |
| `copy2-1` | 2 | 49,9 % [49,8 ; 50,1] | 50 % |
| `copy4-1` | 4 | 27,3 % [27,1 ; 27,4] | 25 % |
| `copy4-2` | 4 | 27,2 % [27,0 ; 27,3] | 25 % |
| `long4-1` | 4 | 28,4 % [28,3 ; 28,5] | 25 % |
| `long4-2` | 4 | 28,4 % [28,3 ; 28,6] | 25 % |
| `copy8-1` | 8 | 13,5 % [13,5 ; 13,6] | 12,5 % |

En duel, aucun attaquant n'a trouvé de faille. Cela ne prouve pas qu'il n'y en a pas, car cette mesure ne donne qu'une borne inférieure. À 4 joueurs la faiblesse est réelle, et deux graines la retrouvent. Avec environ trois fois plus de décisions, l'attaquant passe de 27,2 à 28,4 % : l'écart grandit encore, donc la vraie faille est peut-être plus large. À 8 joueurs, le seul attaquant entraîné gagne 1 point.

Un attaquant se spécialise : contre trois `hard`, `long4-1` et `long4-2` ne gagnent que 44,9 % et 45,4 %, là où `table` gagne 59,4 %.

### Ce que chaque élément apporte

À 4 joueurs, 0,15 milliard de décisions, cinq graines par variante. Moyenne des cinq, avec la plus basse et la plus haute ; un joueur moyen gagne 25 % :

| Entraînement | seul contre 3 `hard` | seul contre 3 agents complets |
|---|---|---|
| complet | 65,5 % (64,7 à 66,0) | 23,2 % (22,1 à 24,6) |
| sans les anciennes versions | 63,3 % (60,8 à 66,8) | 24,4 % (23,9 à 24,8) |
| sans les chances calculées | 62,0 % (56,7 à 64,4) | 22,0 % (20,1 à 22,9) |

Les chances calculées aident contre `hard` : 3,5 points en moyenne, et le meilleur entraînement sans elles reste sous le moins bon avec elles. L'utilité des anciennes versions n'est pas démontrée. Elles apportent 2,1 points en moyenne contre `hard`, mais le meilleur entraînement sans elles dépasse tous les autres, et contre des agents entraînés on fait 1,2 point de mieux sans elles. Ces entraînements sont courts : rien ne dit que ce soit pareil à 1 milliard de décisions.

## 5. Ce qui n'a pas marché

**La fin de l'entraînement fait perdre des points contre `hard`.**

![Part des parties gagnées contre hard pendant l'entraînement, à 2, 4 et 8 joueurs, pour cinq graines](figures/courbe-table.png)

Une ligne fine par graine, chacune en moyenne de dix évaluations d'environ 6 000 parties ; la ligne épaisse est la moyenne des cinq. À 2 joueurs, tout est acquis dès les premières dizaines de millions de décisions. Entre 200-300 millions de décisions et les 100 derniers millions, la moyenne passe de 63,6 à 60,6 % à 4 joueurs et de 60,7 à 55,2 % à 8 joueurs. À 4 joueurs, les cinq graines baissent ; à 8, quatre baissent nettement et la cinquième ne bouge presque pas. Les nombres de la figure suivent l'entraînement ; ceux du tableau plus bas mesurent la version finale, sur 50 000 donnes. L'explication probable est que l'agent se spécialise contre des joueurs qui lui ressemblent, mais elle n'est pas vérifiée. Choisir le point de reprise le meilleur contre `hard` aurait gonflé le tableau ci-dessus ; c'est la version finale qui est mesurée et livrée.

**Le résultat à 8 joueurs dépend de la graine.** Cinq entraînements identiques donnent, contre `hard` :

| Joueurs | Graine 1 (`table`) | 2 | 3 | 4 | 5 | Moyenne | Écart-type |
|---|---|---|---|---|---|---|---|
| 2 | 59,5 % | 59,4 % | 59,5 % | 58,9 % | 59,9 % | 59,4 % | 0,4 |
| 4 | 59,4 % | 60,6 % | 60,0 % | 61,1 % | 61,6 % | 60,5 % | 0,9 |
| 8 | 47,6 % | 58,1 % | 49,0 % | 58,7 % | 53,9 % | 53,5 % | 5,1 |

À 8 joueurs, l'agent dépasse toujours largement un joueur moyen (12,5 %), mais l'ampleur change d'un entraînement à l'autre. `table`, la version du jeu, y est la moins bonne des cinq. Contre `normal`, les cinq restent groupés, de 28,1 à 28,8 %.

**Des agents issus de graines différentes s'entendent mal.** Seul parmi les copies d'un autre entraînement, un agent gagne toujours moins qu'un joueur moyen : 21,2 à 23,8 % à 4 joueurs, 5,9 à 12,1 % à 8. Chacun semble avoir appris une façon de jouer qui marche surtout entre semblables.

**Le premier attaquant à 4 joueurs était trop faible.** Parti de zéro, il plafonnait à 20,4 %, moins qu'un joueur moyen, et ne disait donc rien de sa cible. Partir d'une copie de la cible a rendu la mesure utile.

## 6. L'agent dans le jeu

C'est le niveau « Difficile » depuis le 25 décembre. Les poids sont ceux de `table`, première graine, choisie avant que les quatre autres existent. À 4 joueurs, les cinq se valent comme adversaires : un agent d'une autre graine gagne en moyenne de 22,2 à 22,9 % parmi leurs copies. À 8 joueurs, `table-4` paraît plus forte (7,4 %, contre 9,6 à 10,6 % pour les autres). `table` reste pour l'instant la seule dont on a mesuré l'exploitabilité.

Un test vérifie que le jeu voit les mêmes nombres et donne les mêmes probabilités qu'à l'entraînement, à 0,01 près.

## 7. Limites

- Tout est mesuré entre programmes. Aucun résultat contre des humains n'est disponible.
- Dans le jeu, on peut remplacer sa vie pendant le tour d'un autre ; l'agent ne le fait qu'à son tour.
- Le tableau contre les bots, au début de la partie 4, porte sur une seule graine. Ses intervalles couvrent le hasard des donnes, pas celui de l'entraînement ; la dispersion entre graines est dans la partie 5.
- L'exploitabilité n'est mesurée que pour `table`, et à 8 joueurs avec un seul attaquant.
- PPO n'a pas encore été validé sur un problème dont la solution est connue.

## 8. Refaire les mesures

Les commandes sont dans [`ml/README.md`](../ml/README.md), les chiffres bruts dans `ml/results/`. La figure se redessine depuis `ml/` avec `python -m shield_rl.figures ../docs/figures/courbe-table.png results/curves/table*.jsonl` (matplotlib en plus).
