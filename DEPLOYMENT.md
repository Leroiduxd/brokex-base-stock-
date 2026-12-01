# BROKEX V1 — Guide de Déploiement Base Mainnet (`DEPLOYMENT.md`)

> [!CAUTION]
> **Aucun contrat n'a été déployé sur Base Mainnet et aucune clé privée n'a été utilisée.**
> Ne déployer en production qu'après audit externe complet, mise à jour vers la dernière version stable de Foundry, et configuration d'un multisig (ex. Safe) comme `Owner`.

---

## 1. Adresses externes vérifiées sur Base Mainnet (`chainId = 8453`)

| Protocole / Actif | Adresse Base Mainnet | Vérification |
|---|---|---|
| **USDC** | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | 6 décimales |
| **Aave V4 Spoke (Coinbase Stocks)** | `0x17905Db0e4A3514467539956c084180616AE7B8D` | `reserveId = 7` (USDC) |
| **Aave V4 Hub (Coinbase Stocks)** | `0xa4d5947Eb727A052bae69C593FfC84247EC9864E` | `assetId = 7` (USDC), lu automatiquement via `setAaveAddresses` |
| **NVDAc** | `0xb20000000000000000000078ee7ce2fE4908108C` | 8 décimales ; Pool CL `0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9` |
| **AAPLc** | `0xb200000000000000000000C2e324d24d7eEcd1fb` | 8 décimales ; Pool CL `0xA3b1E3f9747065e2073722Ff4c9027d3eA4994F0` |
| **MSFTc** | `0xB200000000000000000000Ab99cFa739E253872B` | 8 décimales ; Pool CL `0x7103eB3c9590d1281f7dc03b2A9EE27C39dF5D54` |
| **Chainlink NVDA (24/7)** | `0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944` | 8 décimales (`Coinbase NVDA (24/7)`) |
| **Chainlink NVDA (US)** | `0x04689a41629776563E6822F76f2e57D148d28513` | 8 décimales (`Coinbase NVDA`) |
| **Chainlink AAPL** | `0x787f13dEa48Db0897CbCDD985de77809D837F988` | 8 décimales (`Coinbase AAPL`) |
| **Chainlink MSFT** | `0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c` | 8 décimales (`Coinbase MSFT`) |

---

## 2. Ordre de déploiement (5 transactions distinctes)

> Note EIP-7825 (Base) : déployer chaque contrat dans sa propre transaction (chaque déploiement consomme ~2,9 M à 4,8 M de gas, largement sous la limite par transaction).

1. Déployer **`BrokexRegistry(BASE_USDC, multisigOwner, treasury, operator)`**.
2. Déployer **`BrokexVault(address(registry))`**.
3. Déployer **`BrokexRouter(address(registry))`**.
4. Déployer **`LongManager(address(registry))`**.
5. Déployer **`ShortManager(address(registry))`**.
6. Appeler **`registry.setCoreContracts(router, vault, longManager, shortManager)`**.

---

## 3. Valeurs initiales proposées (à valider par gouvernance avant déploiement)

Aucune valeur financière n'est figée en dur dans les contrats ; toutes sont configurées explicitement par `Owner` lors de l'initialisation :

### Frais (`setFeeConfig`)
- `longOpenFeeBps = 10` (0,10 %), `longCloseFeeBps = 10` (0,10 %)
- `longOpenBrokexShareBps = 5000` (50 % BROKEX / 50 % LP), `longCloseBrokexShareBps = 5000`
- `shortOpenFeeBps = 10` (0,10 %, 100 % BROKEX), `shortCloseFeeBps = 10` (0,10 %, 100 % BROKEX)

### Courbe d'intérêts Longs (`setLongRateConfig`)
- `minAprBps = 200` (2 %), `optimalAprBps = 800` (8 %), `maxAprBps = 4000` (40 %), `optimalUtilizationBps = 8000` (80 %)

### Aave V4 (`setAaveAddresses`, `setVaultAaveConfig`, `setShortAaveConfig`)
- `spoke = 0x17905Db0e4A3514467539956c084180616AE7B8D`, `usdcReserveId = 7`
- `localReserveBps = 2000` (20 %), `maxUtilStopDepositBps = 8500` (85 %), `criticalUtilWithdrawBps = 9200` (92 %), `minDepositUsdc = 1_000e6` (1 000 USDC)
- Démarrer avec `globalAaveEnabled = false`, vérifier les dépôts LP et les premiers trades, puis activer indépendamment `vault` puis `shortManager`.

### Par actif (`registerAsset` — ex. NVDAc, AAPLc, MSFTc)
- `chainlinkEnabled = true`, `twapEnabled = true` (Mode A par défaut, modifiable indépendamment)
- `chainlinkMaxAge = 86400` (24 h), `twapWindowSeconds = 300` (5 min), `maxDeviationBps = 200` (2 %)
- `minLeverageBps = 10_000` (1,0x), `maxLongLeverageBps = 20_000` (2,0x), `maxShortLeverageBps = 20_000` (2,0x)
- `longMaxLtvBps = 6000` (60 %), `longLiqLtvBps = 8500` (85 %), `shortLiqMarginBps = 1500` (15 %)
- `shortAprBps = 800` (8 %), `maxShortBorrowBps = 5000` (50 %), `provisionHaircutBps = 500` (5 %)

---

## 4. Checklist post-déploiement (avant ouverture publique)

1. Vérifier les 5 contrats sur BaseScan (`Solc 0.8.24`, `optimizer_runs = 50`, `via_ir = false`, `evm_version = cancun`).
2. Vérifier `registry.owner() == multisigOwner`, `registry.treasury() == treasury`, `registry.operator() == operator`.
3. Vérifier `vault.decimals() == 9` (`brkUSDC`) et `vault.asset() == BASE_USDC`.
4. Effectuer un dépôt LP initial de départ (ex. 1 000 USDC) pour initialiser la liquidité.
5. Vérifier `registry.getRiskPrice18(asset)` pour chaque actif enregistré.
6. Démarrer les bots Keeper permissionless (`processWithdrawals`, `rebalanceAave`, `liquidateLong`/`liquidateShort`, `executeOrder`, `recallShort`, `updateLongProvision`/`updateShortProvision`).
