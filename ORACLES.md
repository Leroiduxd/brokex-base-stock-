# BROKEX V1 — Oracles Chainlink & TWAP Aerodrome (`ORACLES.md`)

---

## 1. Architecture oracle centralisée

Toute la logique oracle réside dans `src/libraries/OracleLib.sol` et `src/libraries/AerodromeLib.sol`, exposée en point unique par `BrokexRegistry` (`getRiskPrice18`, `verifySwapExecution`). La NAV du Vault (`BrokexVault.totalAssets()`) ne dépend plus d'aucun appel oracle.

- **Source d'exécution** : pools Aerodrome Slipstream CL appelées directement via `pool.swap(...)` (Exact Input et Exact Output natifs).
- **TWAP on-chain natif** : calculé directement depuis `pool.observe([twapWindowSeconds, 0])` sans aucune API externe ni Keeper dédié.
- **Chainlink** : protection configurable via `AggregatorV3Interface.latestRoundData()` avec paramètre local `maxDeviationBps` (Chainlink n'exposant pas son seuil interne de mise à jour).

---

## 2. Configuration indépendante par actif (`BrokexRegistry.setAssetOracleConfig`)

| Paramètre | Type | Bornes validées | Valeur initiale proposée |
|---|---|---|---|
| `chainlinkEnabled` | `bool` | `true` / `false` | `true` |
| `twapEnabled` | `bool` | `true` / `false` | `true` |
| `chainlinkFeed` | `address` | ≠ 0 si `chainlinkEnabled` | Feed Chainlink Base vérifié |
| `chainlinkMaxAge` | `uint32` | `[60s, 7 days]` | `86400` (24 heures) |
| `maxDeviationBps` | `uint16` | `[10, 5000]` | `200` (2 %) |
| `twapWindowSeconds` | `uint32` | `[60s, 3600s]` | `300` (5 minutes) |

---

## 3. Matrice des 4 configurations possibles

| Mode | `chainlinkEnabled` | `twapEnabled` | Prix de risque (`getRiskPrice18` : Liquidations, SL/TP) | Vérification d'exécution Swap (`verifySwapExecution`) |
|---|:---:|:---:|---|---|
| **A** | ON | ON | TWAP **obligatoire** (revert `TwapUnavailable` si absent) + contrôle de déviation `maxDeviationBps` contre Chainlink si Chainlink est valide et frais (Chainlink périmé ignoré). | Contrôle de déviation `execPrice` vs Chainlink si valide et frais (pas de TWAP systématique sur Market ; Chainlink périmé ignoré). |
| **B** | ON | OFF | Chainlink utilisé si valide et frais ; si périmé (`> chainlinkMaxAge`) ou non valide, ignoré → prix spot Aerodrome `slot0`. | Contrôle de déviation `execPrice` vs Chainlink si valide et frais ; si périmé, ignoré. |
| **C** | OFF | ON | TWAP **obligatoire** ; revert `TwapUnavailable` si `pool.observe` échoue. | Slippage max obligatoire (Chainlink ignoré). |
| **D** | OFF | OFF | Les deux oracles ignorés ; **prix spot Aerodrome (`slot0`)** utilisé y compris pour liquidations et SL/TP. | Slippage max obligatoire (oracles ignorés). |

### Règles invariantes
- **Chainlink périmé** (`block.timestamp - updatedAt > chainlinkMaxAge`) : **toujours ignoré, jamais bloquant** (essentiel pour les actions US fermées la nuit et le week-end).
- **Chainlink invalide** (`answer <= 0`, `updatedAt == 0`, `answeredInRound < roundId`, ou `updatedAt > block.timestamp`) : **jamais considéré comme un prix valide** (retourne `valid = false`, aucune division par zéro).
- **Slippage & Deadline** : `minSharesOut` / `minUsdcOut` / `maxSharesIn` / `maxUsdcIn` et `deadline` restent **strictement obligatoires** dans les 4 modes.

---

## 4. Contrats externes vérifiés sur Base Mainnet (`chainId = 8453`)

| Actif | Pool Aerodrome CL (Factory `0xf8f2eB...`) | Cardinalité TWAP observée | Feed Chainlink vérifié |
|---|---|---:|---|
| **NVDAc** | `0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9` | 8 000 | `0x04689a41629776563E6822F76f2e57D148d28513` (US) / `0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944` (24/7) |
| **AAPLc** | `0xA3b1E3f9747065e2073722Ff4c9027d3eA4994F0` | 2 400 | `0x787f13dEa48Db0897CbCDD985de77809D837F988` |
| **MSFTc** | `0x7103eB3c9590d1281f7dc03b2A9EE27C39dF5D54` | 2 048 | `0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c` |
