# BROKEX V1 — Sécurité, Invariants et Revue Statique (`SECURITY.md`)

> [!WARNING]
> **AVERTISSEMENT IMPORTANT** : Le fait que l'ensemble de la suite de tests unitaires, fuzz, invariants et fork passe **NE SIGNIFIE PAS** que ces smart contracts sont audités. Une revue de sécurité indépendante par un auditeur externe est obligatoire avant tout déploiement sur Base Mainnet avec des fonds réels.

---

## 1. Modèle de sécurité et séparation des privilèges

| Acteur | Pouvoirs | Restrictions strictes codées on-chain |
|---|---|---|
| **Owner** (`Ownable2Step`) | Configuration `BrokexRegistry`, `claimRevenue()` vers `Treasury`, `forceCloseLong` / `forceCloseShort` | Ne peut **jamais** retirer les fonds LP du Vault, ne peut **jamais** retirer le principal des garanties shorts (`totalShortCollateralUsdc`), ne peut **jamais** fixer un prix arbitraire ni confisquer le surplus d'un trader lors d'une fermeture forcée. |
| **Operator** | `forceCloseLong` / `forceCloseShort` | Ne peut **jamais** modifier aucun paramètre du Registry, ne peut **jamais** appeler `claimRevenue()`, ne peut **jamais** détourner le surplus d'une position fermée. |
| **Keeper public** | Liquidations (sous seuils normaux), ordres Limit/SL/TP, rappels shorts (sous déficit vérifié), provisions, `rebalanceAave`, `withdrawFromAaveOnDisable`, `processWithdrawals` FIFO | Aucun privilège administratif, aucun accès aux fonds, aucune récompense extractible en V1. |

---

## 2. Invariants fondamentaux garantis et testés (Stateful Invariant Fuzzing)

1. **Conservation des USDC** : aucun USDC ne peut être créé artificiellement (`usdc.totalSupply()` constant hors yield externe simulé).
2. **Conservation physique des actions** : `totalBorrowedShares[a] <= totalLongShares[a]` et `IERC20(a).balanceOf(longManager) >= totalLongShares[a] - totalBorrowedShares[a]`.
3. **Intégrité des positions cumulatives** : la somme exacte de tous les `pos.shares` égale `totalLongShares`, la somme de tous les `pos.debtShares` égale `totalLongDebtShares`, la somme de tous les `shortPos.sharesOwed` égale `totalBorrowedShares`, et la somme de tous les `shortPos.collateralUsdc` égale `totalShortCollateralUsdc`.
4. **Isolation stricte `ShortManager` ↔ `BrokexVault`** : `ShortManager` ne détient aucune référence à `BrokexVault` et ne peut jamais l'appeler directement.
5. **Protection du principal short** : `usdc.balanceOf(shortManager) + shortManager.aaveSuppliedAssets() >= totalShortCollateralUsdc` vérifié avant et après chaque `claimRevenue()`.
6. **Isolation de la NAV LP** : `BrokexVault.totalAssets()` n'inclut jamais `totalShortCollateralUsdc`, les produits de vente short, le rendement Aave de `ShortManager` ni `brokexAccruedRevenue`.
7. **Protection stricte de la réserve FIFO** : ni `borrowForLong`, ni `rebalanceAave`, ni `coverShortDeficit` ne peuvent entamer `queuedWithdrawalAssets()`.
8. **Résilience blacklist USDC** : `BrokexVault.processWithdrawals` bascule sur `claimableUsdc` si un transfert USDC direct échoue, empêchant tout blocage (DoS) de la file FIFO.
9. **Protection contre l'attaque d'inflation ERC-4626** : `_decimalsOffset() = 3` (OpenZeppelin v5, `brkUSDC` à 9 décimales).
10. **Sécurité des callbacks Aerodrome CL** : `uniswapV3SwapCallback` vérifie strictement `msg.sender == _activeSwapPool` (remis à zéro immédiatement après `swap`) + `ReentrancyGuard` sur toutes les fonctions d'état.
11. **Anti-double clôture & invalidation $O(1)$** : `reservedCloseShares` empêche toute double réservation, et `positionEpoch` invalide instantanément tous les anciens ordres de fermeture dès la clôture complète d'une position.

---

## 3. Résultats d'analyse statique et limitations connues

- **Compilateur Solc 0.8.24** : **0 warning, 0 error** lors de `forge build --force`.
- **Analyse de motifs dangereux sur `src/`** : `0` occurrence de `tx.origin`, `selfdestruct`, `delegatecall` ou `assembly` inline.
- **Outils externes (`slither` / `aderyn`)** : non installés sur l'environnement local ; exécution recommandée en CI dédiée avant audit externe (`slither . --config-file ...`).
- **Limitations documentées à garder en tête lors de l'audit** :
  1. **Pools Aerodrome directes CL uniquement** : l'appel direct `ICLPool.swap` suppose une pool Slipstream CL `Stock/USDC` directe.
  2. **Liquidité des pools tokenisées** : comme observé sur le fork Base Mainnet (`NVDAc/USDC` ~18,7 k USDC sur le tick actif), des tailles de position trop importantes par rapport à la profondeur du tick peuvent provoquer un fort impact de prix et déclencher `OracleDeviationTooHigh` ou du slippage — un plafond de taille ou un suivi de profondeur côté frontend/opérations est recommandé.
  3. **Centralisation Owner / Operator** : conformément à la spécification V1 (pas de timelock interne, `forceCloseLong`/`forceCloseShort` inconditionnels), le wallet `Owner` doit impérativement être un **multisig sécurisé (Safe)** en production.
  4. **Provisionnement des positions individuelles** : les provisions agrégées par actif protègent instantanément la NAV en cas de krach de marché, mais pour une position isolée sous-collatéralisée dans un marché globalement sain, la mise à jour de sa provision individuelle dépend d'un appel permissionless `updateLongProvision` / `updateShortProvision` (recommandé dans le bot Keeper off-chain).
