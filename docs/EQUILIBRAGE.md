# Équilibrage de SHIELD

Deux études : celle du 22 décembre 2026 sur les règles en ligne, et celle du 8 novembre 2026, gardée comme historique.

## Étude du 22 décembre 2026 : règles en vigueur

**Base de comparaison : « règles en vigueur »**, c'est-à-dire `DEFAULT_RULES` du moteur : 2 jokers par paquet, charge perdue sur tout coup qui fait des dégâts, +3 HP pour le second joueur à 2 joueurs, remplacement de vie à 5 HP ou moins.

Méthode :
- `npm run balance -w @shield/engine` régénère tous les chiffres de cette section (environ 40 s).
- 10 000 parties par mesure, graines 1000 à 10999. Règles et bot du commit `77c8701`.
- « ± » donne l'intervalle de confiance à 95 %, calculé en prenant la partie comme unité.
- **L'équilibre est mesuré entre bots, pas entre humains.** Les bots ne voient que ce qu'un joueur a le droit de voir.
- Les bots, ici comme dans le jeu, ne remplacent leur vie que pendant leur propre tour. Un humain peut le faire à tout moment : c'est un écart avec les parties réelles.

### Rythme et équité

Bot du jeu à toutes les places.

| | 2 joueurs | 4 joueurs | 8 joueurs |
|---|---|---|---|
| Durée médiane (tours de table) | 5,0 | 6,3 | 6,8 |
| Durée médiane (tours au total) | 10 | 25 | 54 |
| Victoires du premier joueur | **54,4 % ± 1,0** | 24,1 % ± 0,8 | 12,4 % ± 0,6 |
| Part équitable | 50 % | 25 % | 12,5 % |
| Actions : charger | 51,9 % ± 0,2 | 51,0 % ± 0,1 | 49,7 % ± 0,1 |
| Actions : attaquer | 35,2 % ± 0,1 | 37,7 % ± 0,1 | 39,4 % ± 0,1 |
| Actions : boucliers | 12,9 % ± 0,2 | 11,3 % ± 0,1 | 10,9 % ± 0,1 |
| Attaques bloquées | 20,9 % ± 0,4 | 20,3 % ± 0,2 | 20,1 % ± 0,2 |
| Dégâts moyens par attaque | 7,08 ± 0,07 | 7,01 ± 0,04 | 7,03 ± 0,03 |
| Parties avec remélange de la défausse | 0,0 % ± 0,0 | 8,4 % ± 0,5 | 3,1 % ± 0,3 |

Aucune partie bloquée.

### Avantage du premier joueur à 2 joueurs

| Règles | Victoires du premier joueur |
|---|---|
| Règles en vigueur (+3 HP, jokers) | **54,4 % ± 1,0** |
| Sans bonus de HP | 59,8 % ± 1,0 |
| +4 HP | 52,3 % ± 1,0 |
| +5 HP | 50,2 % ± 1,0 |
| +3 HP, sans jokers | 53,0 % ± 1,0 |
| Sans bonus, sans jokers | 59,4 % ± 1,0 |

- **L'avantage du premier joueur reste significatif** : l'intervalle de 54,4 % ± 1,0 ne contient pas 50 %. Le bonus de +3 HP le réduit d'environ 5 points sans l'effacer.
- Les jokers n'expliquent pas tout : sans eux, le premier joueur gagne encore 53,0 % ± 1,0.
- À 4 joueurs, le premier joueur est très légèrement sous la part équitable. À 8 joueurs, aucun écart n'est mesuré.

### Stratégies contre le bot du jeu

À 2 joueurs, en changeant de place à chaque partie. 50 % = même niveau que le bot.

| Stratégie | Victoires |
|---|---|
| **Ancien bot** (celui d'avant le changement de la règle de charge) | **49,1 % ± 1,0** |
| Ancien bot, sans jokers | 49,7 % ± 1,0 |
| Charger 1 carte puis attaquer | 41,9 % ± 1,0 |
| Bouclier d'abord | 34,1 % ± 0,9 |
| Charger 2 cartes puis attaquer | 26,2 % ± 0,9 |
| Attaquer sans jamais charger | 24,7 % ± 0,8 |
| Charger 3 cartes puis attaquer | 22,2 % ± 0,8 |
| Charger 4 cartes puis attaquer | 12,3 % ± 0,6 |
| Jouer au hasard | 10,7 % ± 0,6 |

- **Le bot actuel ne bat pas l'ancien** : aucun gain mesurable, avec ou sans jokers. Son réajustement à la nouvelle règle de charge n'a rien apporté de visible à 2 joueurs.
- Empiler les charges reste une mauvaise idée, et réfléchir paie nettement contre le hasard.

### Un ou deux paquets à 8 joueurs

Part des cartes d'attaque et de vie révélées qui avaient déjà été vues dans la partie : 25,2 % ± 0,2 avec un paquet, 0,2 % avec deux.

### Réglage possible (décision de l'auteur)

+5 HP au lieu de +3 HP pour le second joueur donnerait 50,2 % ± 1,0 entre bots. Aucune règle n'a été changée.

## Niveaux de l'ordinateur (24 décembre 2026)

Part de victoires d'un seul bot du niveau indiqué contre des bots « normal », 4 000 parties par ligne, places tournantes :

| Niveau testé | 2 joueurs (hasard 50 %) | 4 joueurs (hasard 25 %) |
|---|---:|---:|
| Facile | 39,9 % | 22,3 % |
| Difficile écrit à la main (`hard`) | 53,9 % | 37,5 % |

Depuis le 25 décembre 2026, « Difficile » dans le jeu est l'agent entraîné par renforcement ; `hard` ne le remplace que si le réseau ne se télécharge pas. À 2 joueurs, l'agent gagne 59,4 % des duels contre `hard`, intervalle de 58,9 à 60,0 (voir `ml/README.md`).

Le bot `hard` ne triche pas : il voit la même vue publique que les autres et utilise les probabilités exactes de `odds.ts`. Ses poids viennent d'une recherche aléatoire sur des parties simulées. `packages/engine/test/levels.test.ts` vérifie l'ordre des trois niveaux.

## Historique : étude du 8 novembre 2026

Cette étude porte sur **d'anciennes règles, sans jokers**, et n'est plus reproductible avec la commande actuelle. Ses chiffres n'ont pas d'intervalle de confiance. « Règles actuelles » y désigne les règles d'avant les décisions finales. Elle explique pourquoi les règles ont changé ; pour l'état du jeu, voir l'étude ci-dessus.

Méthode : simulations du moteur de règles, 800 à 1 500 parties par configuration.
« smart » = le bot du jeu. Les stratégies testées voient seulement ce qu'un joueur a le droit de voir.

### Règles actuelles

| | 2 joueurs | 4 joueurs | 8 joueurs |
|---|---|---|---|
| Durée médiane (tours de table) | 3,5 | 5,3 | 6,3 |
| Durée médiane (tours au total) | 7 | 22 | 50 |
| Victoires du premier joueur (part équitable) | **55–57 %** (50 %) | 26 % (25 %) | 13 % (12,5 %) |
| Actions : charger / attaquer / boucliers | 54 % / 38 % / 8 % | 53 % / 40 % / 7 % | 52 % / 41 % / 7 % |

- Attaques bloquées : environ 18 %. Dégâts moyens par attaque : 7.
- Aucune partie bloquée sur des milliers ; le remélange de la défausse n'arrive qu'à 6–8 joueurs.
- **Réfléchir paie** : jouer au hasard gagne 14 % au lieu de 50 % à 2 joueurs.

### Problèmes constatés

1. **La charge domine.** Le bouclier ne se soustrait qu'une fois par attaque, donc combiner des cartes est presque toujours meilleur. « Charger 1 à 3 cartes puis attaquer » vaut le bot ; « attaquer sans charger » tombe à 21 %. Changer un bouclier ne sert presque jamais (7 % des actions).
2. **À 2 joueurs, le premier joueur a un avantage** (55–57 %). Au-delà de 3 joueurs, toutes les places sont équitables.

### Variantes testées

| Variante | Effet |
|---|---|
| Charge limitée à 2 ou 3 cartes | Presque aucun effet : la charge reste dominante. |
| **Charge perdue dès qu'on prend des dégâts** | Accumuler devient risqué (charger 4 cartes : 10 % de victoires). Les stratégies défensives remontent (29 % → 35 %), attaquer sans charger aussi (21 % → 25 %). Plus de diversité. Parties légèrement plus longues. |
| Pas d'attaque au tour 1 | Ne corrige pas l'avantage du premier joueur (56 %). |
| 2 joueurs : le second commence avec 1 carte en charge | Trop fort : le premier joueur tombe à 39,5 %. |
| **2 joueurs : le second commence avec +3 HP** | Équilibré : 51 % pour le premier joueur. Parties 2 joueurs un peu plus longues (4,5 tours de table). |
| 2 joueurs : +4 HP | 49 % pour le premier joueur. |

### Recommandations (à valider par l'auteur du jeu)

1. **Charge perdue sur tout coup qui fait des dégâts** (au lieu de « si l'attaque dépasse la charge ») : casse la stratégie dominante et rend le bouclier plus important.
2. **À 2 joueurs, +3 HP pour le second joueur.**

Les deux variantes sont déjà dans le moteur (`rules: { chargeLoss: 'anyDamage', secondPlayerHp: 3 }`), désactivées par défaut.
Après décision, le bot devra être réajusté à la nouvelle règle de charge.

### Décisions (8 novembre 2026)

L'auteur a retenu les deux recommandations, devenues les règles par défaut du moteur :
- charge perdue sur tout coup qui fait des dégâts ;
- à 2 joueurs, +3 HP pour le second joueur.

Résultats avec ces règles et le bot réajusté (1 200 parties par mesure) :
- 2 joueurs : 4,5 tours de table, premier joueur 51,8 %.
- Le meilleur rythme devient « charger une fois puis frapper » ; empiler 2 cartes ou plus fait tomber à 10–23 % de victoires.
- Actions sur les boucliers : 9 % (contre 7 %).
