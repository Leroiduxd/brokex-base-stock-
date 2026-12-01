# BROKEX V1 — Référence des Smart Contracts (`CONTRACTS.md`)

> **Statut** : Code compilé et testé sous Foundry (`Solc 0.8.24`, `optimizer_runs = 50`, `via_ir = false`). **Non audité par un tiers externe.**

## 1. Vue d'ensemble des 5 contrats déployés

| Contrat | Fichier | Taille runtime | Marge EIP-170 (24 576 B) | Rôle principal |
|---|---|---:|---:|---|
| **`BrokexRegistry`** | `src/BrokexRegistry.sol` | 19 662 B | +4 914 B | Configuration centrale, marchés, oracles (4 modes), frais, taux, Aave V4, `Ownable2Step` + `Operator` |
| **`BrokexRouter`** | `src/BrokexRouter.sol` | 15 062 B | +9 514 B | Point d'entrée unique traders (seule approbation USDC), Market + ordres on-chain Limit / SL / TP |
| **`BrokexVault`** | `src/BrokexVault.sol` | 14 431 B | +10 145 B | ERC-4626 `brkUSDC` (`_decimalsOffset() = 3`, 9 décimales), file FIFO, prêts longs, Aave V4 LP |
| **`LongManager`** | `src/LongManager.sol` | 23 497 B | +1 079 B | Positions longues cumulatives, garde physique actions, index dette, prêt actions, rappels, provisions, backstop |
| **`ShortManager`** | `src/ShortManager.sol` | 24 039 B | +537 B | Positions courtes cumulatives, swaps Exact Output, garanties USDC, APR fixe pondéré, Aave V4 short |

Bibliothèques internes non déployées :
- `src/libraries/BrokexTypes.sol` — Constantes, structs, enums et erreurs personnalisées.
- `src/libraries/AerodromeLib.sol` — `TickMath`, conversions `sqrtPriceX96` ↔ USD `1e18`, `observe()` TWAP.
- `src/libraries/OracleLib.sol` — Logique 4 modes Chainlink/TWAP (compilée en exemplaire unique dans `BrokexRegistry`).
- `src/libraries/AaveV4Helper.sol` — Opérations Aave V4 `ISpoke`/`IHub` avec vérification systématique des deltas de solde USDC.

---

## 2. `BrokexRegistry`

### Administration (`onlyOwner`, transfert en 2 étapes via `Ownable2Step`)
- `setCoreContracts(router, vault, longManager, shortManager)` — Enregistre les 4 autres contrats principaux.
- `registerAsset(asset, cfg)` / `updateAssetConfig(asset, cfg)` — Enregistre ou met à jour un marché (`<= 32` actifs max), vérifie que la pool Aerodrome correspond à `(USDC, asset)`, détecte automatiquement `usdcIsToken0`, `assetDecimals` et `feedDecimals`.
- `setAssetStatus(asset, active, shortEnabled)` — Active/désactive un marché ou les nouveaux shorts indépendamment.
- `setAssetOracleConfig(asset, feed, chainlinkEnabled, twapEnabled, chainlinkMaxAge, maxDeviationBps, twapWindowSeconds)` — Configure indépendamment Chainlink et TWAP par actif.
- `setAssetShortApr(asset, shortAprBps)` / `setAssetRiskParams(...)` — Ajuste taux short et paramètres de risque.
- `setFeeConfig(cfg)` / `setLongRateConfig(cfg)` — Met à jour frais, répartitions et courbe d'intérêt longue.
- `setAaveAddresses(spoke, usdcReserveId)` — Vérifie on-chain `ISpoke.getReserve(reserveId).underlying == usdc` et enregistre `hub` et `assetId`.
- `setGlobalAaveEnabled(enabled)` / `setVaultAaveConfig(cfg)` / `setShortAaveConfig(cfg)` — À la désactivation, tente immédiatement de rapatrier les USDC disponibles depuis Aave V4.
- `setTreasury(treasury)` / `setOperator(operator)` / `setOpensPaused(paused)`.

### Vues centralisées
- `getRiskPrice18(asset)` / `tryGetRiskPrice18(asset)` / `verifySwapExecution(asset, execPrice18)` — Source unique d'évaluation oracle pour `BrokexRouter`, `LongManager` et `ShortManager`.

---

## 3. `BrokexRouter`

Seul contrat recevant `USDC.approve(...)` de la part des traders. Aucun Manager ne fait `transferFrom` depuis un trader.

- **Market** : `openLong`, `closeLong`, `requestLongClose`, `addLongMargin`, `openShort`, `closeShort`, `addShortMargin`.
- **Ordres on-chain (sans EIP-712)** :
  - `createLimitOpenOrder(asset, isLong, marginUsdc, leverageBps, limitPrice18, expiry)` — Bloque la marge brute dans `BrokexRouter`.
  - `createCloseOrder(asset, orderType, shares, triggerPrice18, maxSlippageBps, expiry)` — Réserve `shares` dans le Manager concerné et enregistre `positionEpoch`.
  - `cancelOrder(orderId)` — Par le trader à tout moment, ou par un Keeper si expiré ou si `positionEpoch` est obsolète.
  - `executeOrder(orderId, slippageBound, deadline)` — Exécution publique par Keeper avec respect du prix limite (Limit) ou du prix de risque + `maxSlippageBps` (SL/TP).

---

## 4. `BrokexVault`

- **ERC-4626 (`brkUSDC`)** : `_decimalsOffset() = 3` (USDC 6 décimales → `brkUSDC` 9 décimales).
- **Dépôts / Retraits instantanés** : `deposit`, `mint`, `withdraw`, `redeem`. Les retraits instantanés sont autorisés **uniquement** si la file FIFO est vide (`totalQueuedShares == 0`) et dans la limite des liquidités disponibles.
- **File FIFO** :
  - `requestRedeem(shares)` — Transfère `brkUSDC` au Vault sans brûler les parts (elles continuent à participer aux gains/pertes jusqu'au paiement).
  - `processWithdrawals(maxRequests)` — Keeper public, borné (`<= 50`), paiement total ou partiel strictement en tête de file, fallback pull (`claimWithdrawal()`) si le destinataire est blacklisté USDC.
- **Prêts & Backstop (`onlyLongManager`)** : `borrowForLong`, `repayFromLong`, `depositLpFee`, `coverShortDeficit` (ne touche **jamais** la réserve FIFO).
- **Aave V4** : `rebalanceAave()`, `withdrawFromAaveOnDisable()`.

---

## 5. `LongManager`

- **Positions longues (`onlyRouter`)** : `openLong` (Exact Input USDC → Stock), `closeLong` (Exact Input Stock → USDC), `requestPendingClose` (irrévocable jusqu'à exécution ou expiration), `addMargin`, `reserveShares`, `releaseShares`.
- **Keepers publics** : `accrueLongInterest`, `executePendingLongClose`, `expirePendingLongClose`, `recallShort`, `recallShortForLiquidation`, `liquidateLong`, `updateLongProvision`.
- **Prêt d'actions & Relais Backstop (`onlyShortManager`)** : `borrowSharesForShort` (vérifie stock physique libre + plafond short), `returnSharesFromShort` (vérifie la présence physique réelle des actions), `requestShortBackstop`.
- **Admin** : `forceCloseLong` (`Owner` ou `Operator`, sans motif imposé, prix réel Aerodrome, surplus au trader), `claimRevenue` (`Owner` → `Treasury`).

---

## 6. `ShortManager`

- **N'appelle jamais `BrokexVault` directement.**
- **Positions courtes (`onlyRouter`)** : `openShort` (Exact Output USDC, emprunt exact dans le callback), `closeShort` (Exact Output Stock, restitution physique exacte à `LongManager`), `addMargin`, `reserveShares`, `releaseShares`.
- **Rappel (`onlyLongManager`)** : `executeRecall`.
- **Keepers publics** : `liquidateShort`, `updateShortProvision`, `rebalanceAave`, `withdrawFromAaveOnDisable`.
- **Admin** : `forceCloseShort` (`Owner` ou `Operator`, sans motif imposé, prix réel Aerodrome, surplus au trader), `claimRevenue` (`Owner` → `Treasury`, borné à `max(0, totalAssets - totalShortCollateralUsdc)`).
