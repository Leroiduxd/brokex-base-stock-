# BROKEX V1 — Intégration Aave V4 (`AAVE.md`)

---

## 1. Contrats Aave V4 vérifiés sur Base Mainnet (`chainId = 8453`)

Aave V4 est déployé et actif sur Base Mainnet (**Coinbase Stocks Hub & Spoke**) :

| Composant | Adresse Base Mainnet vérifiée | Détails vérifiés on-chain |
|---|---|---|
| **Spoke (`IAaveV4Spoke`)** | `0x17905Db0e4A3514467539956c084180616AE7B8D` | Proxy EIP-1967 → Implémentation `0x81a73c282faa932de3b2541cee19549f4bf13b19` |
| **Hub (`IAaveV4Hub`)** | `0xa4d5947Eb727A052bae69C593FfC84247EC9864E` | `Coinbase Stocks Hub` |
| **Réserve USDC** | `reserveId = 7`, `assetId = 7` | `underlying = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (USDC, 6 décimales) |

> **USDC uniquement en V1** : aucune action tokenisée n'est déposée sur Aave en V1 (conformément à la spécification).

---

## 2. Deux compartiments strictement indépendants

| Propriété | Compartiment 1 : `BrokexVault` | Compartiment 2 : `ShortManager` |
|---|---|---|
| Titulaire de la position Aave V4 | `address(vault)` | `address(shortManager)` |
| Origine des USDC | Liquidité LP disponible **hors réserve FIFO** | Garanties + produits de vente shorts + revenus non réclamés |
| Bénéficiaire du rendement Aave | **100 % LP** (reflété directement dans `totalAssets()`) | **100 % BROKEX** (réclamable via `claimRevenue()`) |
| Protection du principal | Réserve FIFO jamais déposée sur Aave | `totalShortCollateralUsdc` jamais réclamable par Treasury |
| Activation indépendante | `vaultAaveConfig.enabled` && `globalAaveEnabled` | `shortAaveConfig.enabled` && `globalAaveEnabled` |

---

## 3. Comptabilité exacte & vérifications de delta

Toute interaction passe par `src/libraries/AaveV4Helper.sol` :
1. **Valeur réelle de la position** : lue en direct via `ISpoke.getUserSuppliedAssets(reserveId, address(this))` (jamais via un compteur interne arbitraire).
2. **Utilisation du Hub** :
   $$U_{Aave} = \left\lfloor \frac{\text{hub.getAssetTotalOwed}(\text{assetId}) \times 10\,000}{\text{hub.getAssetLiquidity}(\text{assetId}) + \text{hub.getAssetTotalOwed}(\text{assetId})} \right\rfloor$$
3. **Vérification des montants réels** :
   - Sur `supply` : approbation forcée exacte (`forceApprove(spoke, amount)` puis remise à `0`) et mesure `balBefore - balAfter`.
   - Sur `withdraw` : montant borné à `min(requested, userSupplied, hubLiquidity)` et mesure `balAfter - balBefore`. Aucun retrait qui n'a pas eu lieu n'est jamais comptabilisé.

---

## 4. Règles de rééquilibrage et désactivation

Paramètres configurables par compartiment (`AaveCompartmentConfig`) :
- `enabled` : activation individuelle.
- `localReserveBps` : pourcentage cible conservé en USDC local (proposition initiale : `2000` = 20 %).
- `minDepositUsdc` : seuil minimal de dépôt (proposition initiale : `1_000e6` USDC).
- `maxUtilStopDepositBps` : seuil d'utilisation Aave au-delà duquel les nouveaux dépôts s'arrêtent (proposition initiale : `8500` = 85 %).
- `criticalUtilWithdrawBps` : seuil critique déclenchant le retrait préventif total disponible (proposition initiale : `9200` = 92 %).

### Comportement à la désactivation (`setGlobalAaveEnabled(false)` ou `cfg.enabled = false`)
1. Les nouveaux dépôts sont immédiatement bloqués.
2. `BrokexRegistry` appelle automatiquement `withdrawFromAaveOnDisable()` sur le(s) compartiment(s) désactivé(s) pour récupérer immédiatement la liquidité disponible sur le Hub.
3. Si la liquidité du Hub est temporairement contrainte, **tout Keeper public** peut rappeler `vault.withdrawFromAaveOnDisable()` et `shortManager.withdrawFromAaveOnDisable()` jusqu'à récupération intégrale.
4. Sur `BrokexVault`, les retraits nécessaires aux prêts longs, aux retraits instantanés et à `processWithdrawals` sont également effectués automatiquement à la demande.
