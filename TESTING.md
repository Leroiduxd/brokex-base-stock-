# BROKEX V1 — Stratégie et Résultats de Tests (`TESTING.md`)

> Exécution complète vérifiée via `forge test -vv` dans `brokex-v1/` : **42 / 42 tests PASS, 0 FAIL, 0 SKIP**.

---

## 1. Couverture des 36 tests obligatoires + tests complémentaires

| # | Scénario obligatoire | Fichier & fonction de test | Résultat |
|---:|---|---|---|
| 1 | Ouverture long x1 (frais déduits de la marge, dette = 0) | `BrokexCore.t.sol::test_01_OpenLong_1x` | ✅ PASS |
| 2 | Ouverture long x1,1 | `BrokexCore.t.sol::test_02_OpenLong_1_1x` | ✅ PASS |
| 3 | Ouverture long x1,7 | `BrokexCore.t.sol::test_03_OpenLong_1_7x` | ✅ PASS |
| 4 | Ouverture long x2 + cumulatif + long/short simultané | `BrokexCore.t.sol::test_04_OpenLong_2x_AndCumulative` | ✅ PASS |
| 5 | Fermeture long totale | `BrokexCore.t.sol::test_05_CloseLong_Full` | ✅ PASS |
| 6 | Fermeture long partielle | `BrokexCore.t.sol::test_06_CloseLong_Partial` | ✅ PASS |
| 7 | Ajout de marge long (+ remboursement excédent) | `BrokexCore.t.sol::test_07_AddLongMargin` | ✅ PASS |
| 8 | Ouverture short (Exact Output USDC) | `BrokexCore.t.sol::test_08_OpenShort` | ✅ PASS |
| 9 | Fermeture short totale (Exact Output Stock) | `BrokexCore.t.sol::test_09_CloseShort_Full` | ✅ PASS |
| 10 | Fermeture short partielle | `BrokexCore.t.sol::test_10_CloseShort_Partial` | ✅ PASS |
| 11 | Ajout de marge short | `BrokexCore.t.sol::test_11_AddShortMargin` | ✅ PASS |
| 12–13 | Plafond short & dépassement bloqué | `BrokexCore.t.sol::test_12_13_ShortCap_And_ExceedReverts` | ✅ PASS |
| 14 | Fermeture short malgré dépassement du plafond | `BrokexCore.t.sol::test_14_CloseShort_DespiteCapExceeded` | ✅ PASS |
| 15 | Rappel de shorts + `PendingLongClose` irrévocable & expiration | `BrokexCore.t.sol::test_15_ShortRecall_And_PendingLongClose` & `test_15b` | ✅ PASS |
| 16 | Liquidation long | `BrokexCore.t.sol::test_16_LiquidateLong` | ✅ PASS |
| 17 | Liquidation short | `BrokexCore.t.sol::test_17_LiquidateShort` | ✅ PASS |
| 18 | Mauvaise dette long (perte réalisée unique dans NAV) | `BrokexCore.t.sol::test_18_LongBadDebt` | ✅ PASS |
| A–I | Modèle NAV sans provisions (indépendance prix/oracles, bad debt exact, Aave, FIFO, ERC-4626) | `BrokexNavModel.t.sol::test_NavA..I` | ✅ PASS |
| 19 | Mauvaise dette short + backstop partiel protégeant FIFO | `BrokexCore.t.sol::test_19_ShortBadDebt_BackstopProtectsFifo` | ✅ PASS |
| 20 | Calcul de NAV (exclusion stricte garanties shorts & BROKEX) | `BrokexVaultAaveFees.t.sol::test_20_VaultNav_ExcludesShortCollateralAndBrokexRevenue` | ✅ PASS |
| 21 | Intérêts longs (index global, courbe kinked) | `BrokexVaultAaveFees.t.sol::test_21_LongInterestAccrual` | ✅ PASS |
| 22 | Intérêts shorts (fixe + APR pondéré sans rétroactivité) | `BrokexVaultAaveFees.t.sol::test_22_ShortInterest_FixedAndWeightedOnIncrease` | ✅ PASS |
| 23–24 | Distribution revenus & réclamation Treasury protégée | `BrokexVaultAaveFees.t.sol::test_23_24_RevenueDistribution_And_TreasuryClaim` | ✅ PASS |
| 25–27 | Dépôt, retrait, yield réel & désactivation Aave V4 + Keeper | `BrokexVaultAaveFees.t.sol::test_25_26_27_AaveV4_Deposit_Withdraw_Yield_And_Disable` | ✅ PASS |
| 28–29 | Retraits FIFO, partiels FIFO, PnL en file & fallback blacklist | `BrokexVaultAaveFees.t.sol::test_28_29_FifoWithdrawals_PartialAndFull_AndBlacklistFallback` | ✅ PASS |
| + | Protection inflation ERC-4626 (`decimalsOffset = 3`) | `BrokexVaultAaveFees.t.sol::test_ERC4626_DecimalsOffset3_InflationAttackProtection` | ✅ PASS |
| 30 | Ordres limites (open/close long & short) | `BrokexOrdersOraclesAdmin.t.sol::test_30_LimitOrders_OpenAndClose_LongAndShort` | ✅ PASS |
| 31 | Annulation, expiration & invalidation epoch | `BrokexOrdersOraclesAdmin.t.sol::test_31_OrderCancellation_Expiration_AndEpochInvalidation` | ✅ PASS |
| 32 | Stop Loss & Take Profit | `BrokexOrdersOraclesAdmin.t.sol::test_32_StopLoss_And_TakeProfit` | ✅ PASS |
| 33–34 | Chainlink périmé, déviation excessive, `answer<=0`, 4 modes A/B/C/D | `BrokexOrdersOraclesAdmin.t.sol::test_33_34_Oracles_StaleChainlink_ExcessiveDeviation_AndAll4Modes` | ✅ PASS |
| 35 | Slippage excessif (long & short, open & close) | `BrokexOrdersOraclesAdmin.t.sol::test_35_ExcessiveSlippage_Reverts` | ✅ PASS |
| 36 | Permissions Owner/Operator/Keeper, `Ownable2Step`, forceClose | `BrokexOrdersOraclesAdmin.t.sol::test_36_Permissions_And_UnconditionalForcedClosures` | ✅ PASS |

---

## 2. Fuzzing & Invariants Stateful (`BrokexFuzzAndInvariants.t.sol`)

- **Stateless Fuzzing** (256 runs par test) :
  - `testFuzz_OpenAndCloseLong_ExactAccounting` ✅
  - `testFuzz_OpenAndCloseShort_ExactShareConservation` ✅
- **Stateful Invariants** (64 runs × profondeur 32 = **2 048 appels aléatoires par invariant, 0 revert inattendu, 0 violation**) :
  - `invariant_NoArtificialUsdcCreation` ✅
  - `invariant_PhysicalShareConservation` ✅
  - `invariant_CumulativeLongAccountingExact` ✅
  - `invariant_CumulativeShortAccountingExact` ✅
  - `invariant_ShortPrincipalNeverTouchedByRevenue` ✅
  - `invariant_VaultNavExcludesShortCollateralAndBrokexRevenue` ✅
  - `invariant_FifoQueueNoDoubleSpend` ✅

---

## 3. Test sur Fork Base Mainnet (`BrokexBaseFork.t.sol`)

`testFork_BaseMainnet_FullLifecycle_AerodromeCL_Chainlink_AaveV4` exécute un cycle complet sur un fork réel de Base Mainnet (`https://base-rpc.publicnode.com`) contre :
- **USDC réel** (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`)
- **Pool Aerodrome CL réelle `NVDAc/USDC`** (`0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9`) : `observe([300,0])` TWAP + `swap()` Exact Input (long) + `swap()` Exact Output (short)
- **Feed Chainlink réel `NVDA (24/7)`** (`0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944`)
- **Spoke & Hub Aave V4 réels** (`0x17905Db0e4A3514467539956c084180616AE7B8D`, `reserveId = 7`) : `supply`, `withdraw`, `getUserSuppliedAssets`, désactivation globale.

> **Note technique d'environnement local (`forge 0.3.0`)** : le token `NVDAc` (`0xb20000000000000000000078ee7ce2fE4908108C`) déployé en 2026 sur Base Mainnet utilise un bytecode débutant par `0xef` non exécutable par `forge 0.3.0` (version déc. 2024). Le test détecte automatiquement cette incompatibilité locale et n'applique un shim ERC-20 8 décimales à `BASE_NVDAC` que si `forge` renvoie `OpcodeNotFound`, tout en conservant la pool Aerodrome CL, Chainlink, USDC et Aave V4 100 % réels. Sur une version récente de Foundry compatible Pectra/Osaka, le shim n'est pas déclenché.

---

## 4. Commandes de reproduction

```bash
cd brokex-v1
forge build --sizes
forge test -vv
```
