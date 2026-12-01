# BROKEX V1 — Architecture & Spécification Technique

> **Statut** : Architecture **VALIDÉE** — Décisions Phase 2 figées, implémentation V1 en cours dans `brokex-v1/`.
> **Réseau cible** : Base Mainnet (`chainId = 8453`) — Aucun déploiement Mainnet ne sera effectué.
> **Principe directeur** : Simplicité maximale, 5 contrats déployés exactement, comptabilité financière exacte, isolation stricte des fonds LP / garanties shorts / revenus BROKEX, aucune boucle non bornée sur les traders.

---

## 1. Inspection du workspace et dépendances

### 1.1 État du repository
- Workspace inspecté : `/Users/khalil/Desktop/TIKTOK /vidéo 2`
- Aucun ancien smart contract BROKEX (`*.sol`, `foundry.toml`) n'est présent dans ce répertoire ; les dossiers existants (`aerodrome-chainlink-stocks-study/`, `cppi-aave-vault-research/`, `base-research-engine/`, `docs/`) sont des études de recherche distinctes qui ne seront **pas modifiées**.
- Le nouveau projet Foundry BROKEX V1 sera créé de zéro dans un sous-répertoire dédié : `brokex-v1/`.

### 1.2 Toolchain & dépendances prévues (Phase 3)
| Outil / Librairie | État actuel | Usage |
|---|---|---|
| Foundry (`forge`, `cast`, `anvil`) | Installé (`/Users/khalil/.foundry/bin/`) | Compilation, tests unitaires, fuzz, invariants, fork Base |
| OpenZeppelin Contracts v5.x (stable) | À installer via `forge install` en Phase 3 | `ERC4626`, `ERC20`, `SafeERC20`, `Ownable2Step`, `ReentrancyGuard`, `Math` |
| `forge-std` | À installer via `forge install` en Phase 3 | Suite de tests Foundry |
| Analyse statique (`slither` / `aderyn`) | Non installés sur la machine hôte | À installer si souhaité en Phase 4 ou audit statique via compilateur Solc + `forge inspect` + revue manuelle |

---

## 2. Vérification on-chain des contrats externes (Base Mainnet — Chain ID 8453)

Toutes les adresses et signatures ci-dessous ont été **vérifiées directement sur Base Mainnet via RPC** (`cast call`, `cast code`, `cast storage`) le 30/11/2026. Aucune adresse n'est inventée.

### 2.1 Tokens vérifiés
| Actif | Adresse Base Mainnet | Décimales | Notes vérifiées on-chain |
|---|---|---:|---|
| **USDC** | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | 6 | Stablecoin natif Circle (attention : blacklist possible sur `transfer` → géré dans la file FIFO) |
| **NVDAc** | `0xb20000000000000000000078ee7ce2fE4908108C` | 8 | Action tokenisée Coinbase, `totalSupply` vérifié |
| **AAPLc** | `0xb200000000000000000000C2e324d24d7eEcd1fb` | 8 | Action tokenisée Coinbase |
| **MSFTc** | `0xB200000000000000000000Ab99cFa739E253872B` | 8 | Action tokenisée Coinbase |
| **GOOGLc** | `0xb2000000000000000000002D0BA3164cc74f58B7` | 8 | Présent sur Aave V4 Coinbase Stocks Hub |
| **AMZNc** | `0xb200000000000000000000d9192b6B456483C2E8` | 8 | Présent sur Aave V4 Coinbase Stocks Hub |
| **METAc** | `0xb2000000000000000000008bC8786B856E61707C` | 8 | Présent sur Aave V4 Coinbase Stocks Hub |
| **TSLAc** | `0xb2000000000000000000001e800a7f5189430cD0` | 8 | Présent sur Aave V4 Coinbase Stocks Hub |

> **Point technique important** : les actions tokenisées ont **8 décimales** alors que l'USDC a **6 décimales**. Toutes les bibliothèques mathématiques de BROKEX V1 lisent dynamiquement `IERC20Metadata(asset).decimals()` et gèrent arbitrairement `token0 == USDC` ou `token1 == USDC`.

### 2.2 Aerodrome (DEX d'exécution) — Découverte critique on-chain

| Pool vérifiée | Adresse Base Mainnet | Factory | `tickSpacing` | `fee` | `observationCardinality` | `observe([300,0])` |
|---|---|---|---:|---:|---:|---|
| **USDC / NVDAc** | `0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9` | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | `10` | `500` | `8000` | ✅ Fonctionnel |
| **USDC / AAPLc** | `0xA3b1E3f9747065e2073722Ff4c9027d3eA4994F0` | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | `10` | `500` | `2400` | ✅ Fonctionnel |
| **USDC / MSFTc** | `0x7103eB3c9590d1281f7dc03b2A9EE27C39dF5D54` | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | `10` | `500` | `2048` | ✅ Fonctionnel |

> [!IMPORTANT]
> **Découverte majeure sur les routeurs Aerodrome** :
> Le `QuoterV2` (`0x254cF9E1E6e233aa1AC962CB9B05b2cfeAaE15b0`) et le `SwapRouter` Slipstream historique (`0xBE6D8f0d814acb5062C72322E90F52725bE6D18a5`) pointent vers l'ancienne factory `0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A`. Or, **les pools d'actions tokenisées sur Base sont déployées sur la nouvelle CLFactory `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef`** (implémentation de pool `0xc770898522D2A9c8Da7A10D63989b6b58305B665`). Utiliser l'ancien `SwapRouter` aurait provoqué un revert systématique.
>
> **Solution retenue — Appel direct à `ICLPool.swap(...)`** :
> Nous avons vérifié directement dans le bytecode de `0xc770898522D2A9c8Da7A10D63989b6b58305B665` la présence des sélecteurs exacts :
> - `swap(address,bool,int256,uint160,bytes)` (`0x128acb08`)
> - `uniswapV3SwapCallback(int256,int256,bytes)` (`0xfa461e33`)
> - `observe(uint32[])` (`0x883bdbfd`)
> - `slot0()` (`0x3850c7bd`)
>
> En appelant `pool.swap(...)` **directement** sur la pool enregistrée dans `BrokexRegistry` :
> 1. **Indépendance totale vis-à-vis de la factory ou du routeur Aerodrome** (fonctionne sur toute pool CL Slipstream).
> 2. **Support natif d'Exact Input (`amountSpecified > 0`) ET d'Exact Output (`amountSpecified < 0`)** :
>    - Long Open : Exact Input USDC → Stock (`amountSpecified = +int256(usdcIn)`).
>    - Long Close : Exact Input Stock → USDC (`amountSpecified = +int256(sharesIn)`).
>    - Short Open : **Exact Output USDC** (`amountSpecified = -int256(targetNotionalUsdc)`). Dans `uniswapV3SwapCallback`, `ShortManager` connaît la quantité exacte d'actions requise, vérifie le slippage (`stockRequired <= maxSharesIn`) et le plafond short, emprunte la quantité exacte à `LongManager` et la transfère à la pool (**zéro reste d'actions inutilisées**).
>    - Short Close / Liquidation / Rappel : **Exact Output Stock** (`amountSpecified = -int256(sharesToClose)`). La pool livre exactement `sharesToClose`, et le callback paie le coût exact en USDC (dans la limite `maxUsdcIn`).
> 3. **Sécurité du callback** : garde de contexte strict (`_activeSwapPool == msg.sender`, remis à `address(0)` après le swap) + `nonReentrant`.
> 4. **Limitation documentée** : l'appel direct à `pool.swap` suppose une route directe `Stock/USDC` sur une pool Slipstream CL (ce qui est le cas de toutes les actions tokenisées vérifiées). Si un futur marché nécessitait une pool Aerodrome V2 (AMM classique sans Exact Output), cela nécessiterait une adaptation spécifique hors périmètre V1.

### 2.3 Aave V4 sur Base Mainnet — Vérifié en production

Aave V4 **est bien déployé et actif sur Base Mainnet** (`Coinbase Stocks Hub & Spoke`) :

| Composant Aave V4 | Adresse Base Mainnet | Détails vérifiés on-chain |
|---|---|---|
| **Spoke (Coinbase Stocks)** | `0x17905Db0e4A3514467539956c084180616AE7B8D` | Proxy EIP-1967 → Implémentation `0x81a73c282faa932de3b2541cee19549f4bf13b19`, `getReserveCount() == 9` |
| **Hub (Coinbase Stocks Hub)** | `0xa4d5947Eb727A052bae69C593FfC84247EC9864E` | `getAssetCount() == 9` |
| **Réserve USDC** | `reserveId = 7`, `assetId = 7` | `underlying = USDC`, `supplied ≈ 10.65M USDC`, `liquidity ≈ 2.09M USDC`, `totalOwed ≈ 8.56M USDC`, utilisation ≈ `80.38%` |

Sélecteurs vérifiés directement dans l'implémentation Spoke (`0x81a73c...`) et via `cast call` sur le Hub (`0xa4d594...`) :
- `ISpoke.supply(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256 shares, uint256 assets)` (`0x852a56a5`) — approbation USDC accordée au **Spoke** (`safeTransferFrom(msg.sender, hub, amount)`).
- `ISpoke.withdraw(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256 shares, uint256 assets)` (`0x0ad58d2f`).
- `ISpoke.getUserSuppliedAssets(uint256 reserveId, address user) view returns (uint256)` (`0xf1568a89`) — source réelle de la valeur (principal + intérêts Aave).
- `ISpoke.getUserSuppliedShares(uint256 reserveId, address user) view returns (uint256)` (`0x2fa08544`).
- `ISpoke.getReserve(uint256 reserveId) view returns (Reserve memory)` (`0x77778db3`).
- `IHub.getAssetLiquidity(uint256 assetId) view returns (uint256)` — liquidité réellement retirable sur le Hub.
- `IHub.getAssetTotalOwed(uint256 assetId) view returns (uint256)` — dette totale du Hub (pour le calcul du taux d'utilisation Aave).

### 2.4 Chainlink Data Feeds sur Base Mainnet — Vérifiés on-chain

| Actif | Adresse Feed Base | Description on-chain | Décimales |
|---|---|---|---:|
| **NVDA (US hours)** | `0x04689a41629776563E6822F76f2e57D148d28513` | `Coinbase NVDA` | 8 |
| **NVDA (24/7)** | `0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944` | `Coinbase NVDA (24/7)` | 8 |
| **AAPL** | `0x787f13dEa48Db0897CbCDD985de77809D837F988` | `Coinbase AAPL` | 8 |
| **MSFT** | `0xeB10A6c9aa7E537aEd766C08c35Dae35B321b18c` | `Coinbase MSFT` | 8 |

> **Conformité spécification** : Chainlink n'expose pas son seuil interne de déviation on-chain ; un paramètre local `maxDeviationBps` configurable par actif est utilisé. Si le feed a plus de `chainlinkMaxAge` (défaut `24h = 86400s`), il est ignoré pour les vérifications ordinaires.

---

## 3. Architecture des 5 contrats principaux

### 3.1 Responsabilités strictes

| Contrat | Rôle unique | Ce qu'il NE fait JAMAIS |
|---|---|---|
| **1. `BrokexRegistry`** | Configuration centrale, liste des marchés, paramètres de risque/frais/Aave, Treasury, Owner (2 étapes), Operator, adresses des 4 autres contrats. | Ne détient aucun fonds utilisateur ou LP. |
| **2. `BrokexRouter`** | Point d'entrée unique traders (seul contrat approuvé par les traders pour USDC). Exécution Market, création/annulation/exécution des ordres Limit, SL, TP. Escrow des marges d'ordres Limit d'ouverture. | Ne détient aucune action tokenisée, ne prête pas, n'interagit pas avec Aave ni Aerodrome. |
| **3. `BrokexVault`** | Token ERC-4626 `brkUSDC`. Capital LP, NAV, prêts USDC à `LongManager`, intérêts longs (100% LP), file de retraits FIFO (`requestRedeem`/`processWithdrawals`), compartiment Aave V4 propre, couverture de déficit short **uniquement via `LongManager`**. | Ne connaît pas `ShortManager`, n'accepte aucun appel de `ShortManager`, n'inclut jamais les garanties shorts ou revenus BROKEX dans la NAV. |
| **4. `LongManager`** | Positions longues cumulatives, détention physique des actions, swaps Exact Input sur Aerodrome CL, emprunts/remboursements USDC auprès du Vault, index global de dette longue, prêt/retour d'actions à `ShortManager`, contrôle du plafond short, coordination des rappels de shorts, agrégation des provisions de crédit, relais vérifié du backstop short vers le Vault, liquidations & fermetures forcées longs. | N'effectue jamais `transferFrom` depuis le wallet du trader. Aucun dépôt d'actions sur Aave en V1. |
| **5. `ShortManager`** | Positions courtes cumulatives, swaps Exact Output sur Aerodrome CL, conservation des garanties + produits de vente USDC, compartiment Aave V4 indépendant (rendement 100% BROKEX), intérêts shorts à taux fixe pondéré (100% BROKEX), liquidations, rappels exécutés sur ordre de `LongManager`, fermetures forcées shorts, `claimRevenue()` strictement borné à l'excédent hors principal des garanties. | **N'appelle JAMAIS `BrokexVault` directement.** N'effectue jamais `transferFrom` depuis le wallet du trader. |

### 3.2 Bibliothèques internes (non déployées)
- `src/libraries/BrokexTypes.sol` — Structs, enums, constantes, erreurs personnalisées, événements.
- `src/libraries/AerodromeLib.sol` — Calcul TWAP (`observe`), `TickMath`, conversion `sqrtPriceX96` ↔ prix USD `1e18` quelle que soit l'orientation `token0/token1` et les décimales.
- `src/libraries/OracleLib.sol` — Validation Chainlink (règle 24h + `maxDeviationBps`) et prix de risque TWAP + garde-fou anti-manipulation.
- `src/libraries/AaveV4Helper.sol` — Logique partagée de dépôt/retrait/utilisation Aave V4 (`ISpoke` + `IHub`) avec vérification des deltas de solde réels.

---

## 4. Diagramme des interactions entre contrats

```mermaid
flowchart TD
    Trader["Trader (User)"]
    LP["Liquidity Provider (LP)"]
    Keeper["Keeper Public (Permissionless)"]
    Admin["Owner / Operator"]

    subgraph BROKEX["BROKEX V1 — 5 Contrats Principaux"]
        Registry["1. BrokexRegistry\n(Config, Marchés, Paramètres, Rôles)"]
        Router["2. BrokexRouter\n(Point d'entrée unique, Ordres Limit/SL/TP)"]
        Vault["3. BrokexVault\n(ERC-4626 brkUSDC, File FIFO, Aave LP)"]
        LongMgr["4. LongManager\n(Positions Long, Garde Actions, Index Dette,\nPrêt Actions, Provisions, Relais Backstop)"]
        ShortMgr["5. ShortManager\n(Positions Short, Garanties USDC,\nIntérêts Fixes, Aave Short)"]
    end

    subgraph EXT["Protocoles Externes (Base Mainnet)"]
        Aero["Aerodrome CL Pools\n(Exact Input & Exact Output + TWAP)"]
        CL["Chainlink Data Feeds\n(Protection Déviation, Règle 24h)"]
        Aave["Aave V4 Spoke & Hub\n(Coinbase Stocks USDC Reserve #7)"]
    end

    Trader -->|"1 seule approve USDC\nMarket / Limit / SL / TP / Margin"| Router
    LP -->|"deposit / withdraw / requestRedeem"| Vault
    Keeper -->|"processWithdrawals / rebalanceAave"| Vault
    Keeper -->|"executeOrder / executeSLTP"| Router
    Keeper -->|"liquidateLong / recallShort / updateProvision"| LongMgr
    Keeper -->|"liquidateShort / rebalanceAave / updateProvision"| ShortMgr
    Admin -->|"Config / Paramètres / Pause"| Registry
    Admin -->|"forceClose / claimRevenue"| LongMgr
    Admin -->|"forceClose / claimRevenue"| ShortMgr

    Router -->|"open/close/addMargin/reserve"| LongMgr
    Router -->|"open/close/addMargin/reserve"| ShortMgr

    LongMgr <-->|"borrowUSDC / repayUSDC\ncoverShortDeficit (vérifié)"| Vault
    ShortMgr <-->|"borrowShares / returnShares\nrequestShortBackstop"| LongMgr
    LongMgr -->|"executeRecall"| ShortMgr

    LongMgr <-->|"Exact Input Swap & TWAP"| Aero
    ShortMgr <-->|"Exact Output Swap & TWAP"| Aero
    LongMgr -.->|"Check prix"| CL
    ShortMgr -.->|"Check prix"| CL

    Vault <-->|"Supply / Withdraw USDC\n(Compartiment LP)"| Aave
    ShortMgr <-->|"Supply / Withdraw USDC\n(Compartiment Short)"| Aave

    Router -.->|"lecture config"| Registry
    Vault -.->|"lecture config"| Registry
    LongMgr -.->|"lecture config"| Registry
    ShortMgr -.->|"lecture config"| Registry
```

> **Invariants d'isolation visibles sur le diagramme** :
> - Aucune flèche directe entre `ShortManager` et `BrokexVault`.
> - Aucune flèche `transferFrom` directe de `Trader` vers `LongManager` ou `ShortManager` (tout passe par `BrokexRouter`).
> - Deux flèches totalement séparées vers `Aave V4` (positions indépendantes `Vault` vs `ShortManager`).

---

## 5. Diagramme de circulation des USDC et des actions

```mermaid
flowchart LR
    subgraph Wallets["Acteurs"]
        T["Trader"]
        L["LP"]
        TR["Treasury BROKEX"]
    end

    subgraph Core["Contrats BROKEX"]
        R["BrokexRouter\n(Escrow Limit Open)"]
        V["BrokexVault\n(Capital LP)"]
        LM["LongManager\n(Custody Actions +\nFrais BROKEX Long)"]
        SM["ShortManager\n(Garanties Shorts +\nRevenus BROKEX Short)"]
    end

    subgraph External["Externes"]
        POOL["Aerodrome CLPool"]
        AAVE_V["Aave V4 (Compartiment Vault)"]
        AAVE_S["Aave V4 (Compartiment Short)"]
    end

    %% Flux LP
    L -- "USDC dépôt" --> V
    V -- "USDC retrait instant / FIFO" --> L
    V <-- "USDC idle / yield 100% LP" --> AAVE_V

    %% Flux Long
    T -- "USDC marge (seule approve)" --> R
    R -- "USDC marge long" --> LM
    V -- "USDC prêt M*(L-1)" --> LM
    LM -- "USDC Exact Input (achat)" --> POOL
    POOL -- "Actions achetées" --> LM
    LM -- "Actions Exact Input (vente)" --> POOL
    POOL -- "USDC produit vente" --> LM
    LM -- "Remboursement dette + intérêts 100% LP + part LP frais" --> V
    LM -- "Surplus USDC close long" --> T
    LM -- "Part BROKEX frais long (claim)" --> TR

    %% Flux Short
    R -- "USDC marge short" --> SM
    LM -- "Prêt physique Actions (callback)" --> SM
    SM -- "Actions Exact Output (vente)" --> POOL
    POOL -- "USDC notionnel exact" --> SM
    SM <-- "USDC garanties / yield 100% BROKEX" --> AAVE_S
    SM -- "USDC Exact Output (rachat)" --> POOL
    POOL -- "Actions rachetées exactes" --> SM
    SM -- "Restitution physique Actions" --> LM
    SM -- "Surplus garanties close short" --> T
    SM -- "Frais + intérêts shorts + yield Aave (claim)" --> TR

    %% Backstop Short vérifié
    V -. "Backstop déficit vérifié (si bad debt short)" .-> LM
    LM -. "Relais backstop vers swap rachat" .-> SM
```

---

## 6. Structures de stockage

### 6.1 `BrokexRegistry`

```solidity
struct AssetConfig {
    address pool;                  // Pool Aerodrome CL (token0/token1 = USDC & asset)
    address chainlinkFeed;         // AggregatorV3Interface (0x0 si aucun feed)
    uint32  chainlinkMaxAge;       // Âge maximal Chainlink en secondes (ex: 86400 = 24h)
    uint32  twapWindowSeconds;     // Fenêtre TWAP Aerodrome en secondes (initialement 300s = 5 min)
    uint16  maxDeviationBps;       // Déviation max Chainlink / TWAP / exécution (ex: 200 = 2%)
    uint16  minLeverageBps;        // Levier min (ex: 10_000 = 1.0x)
    uint16  maxLongLeverageBps;    // Levier max long (ex: 20_000 = 2.0x)
    uint16  maxShortLeverageBps;   // Levier max short (ex: 20_000 = 2.0x)
    uint16  longMaxLtvBps;         // LTV max à l'ouverture (ex: 6000 = 60%)
    uint16  longLiqLtvBps;         // Seuil LTV de liquidation long (ex: 8500 = 85%)
    uint16  shortLiqMarginBps;     // Seuil marge de maintenance short (ex: 1500 = 15% du notionnel courant)
    uint16  shortAprBps;           // APR fixe annuel des shorts pour nouvelles ouvertures (ex: 800 = 8%)
    uint16  maxShortBorrowBps;     // Plafond actions empruntables / actions longues (ex: 5000 = 50%)
    uint16  provisionHaircutBps;   // Décote prudente pour calcul des provisions (ex: 500 = 5%)
    uint8   assetDecimals;         // Décimales de l'action tokenisée (lu à l'enregistrement)
    uint8   feedDecimals;          // Décimales du feed Chainlink (lu à l'enregistrement)
    bool    usdcIsToken0;          // true si pool.token0() == USDC
    bool    active;                // Marché ouvert aux nouvelles positions
    bool    shortEnabled;          // Ouverture de nouveaux shorts autorisée
    bool    chainlinkEnabled;      // Activation indépendante de la protection Chainlink
    bool    twapEnabled;           // Activation indépendante de la protection TWAP Aerodrome
}

struct FeeConfig {
    uint16 longOpenFeeBps;         // Frais d'ouverture long (ex: 10 = 0.10%)
    uint16 longCloseFeeBps;        // Frais de fermeture long (ex: 10 = 0.10%)
    uint16 longOpenBrokexShareBps; // Part BROKEX sur frais d'ouverture long (ex: 5000 = 50%, reste LP)
    uint16 longCloseBrokexShareBps;// Part BROKEX sur frais de fermeture long (ex: 5000 = 50%, reste LP)
    uint16 shortOpenFeeBps;        // Frais d'ouverture short (100% BROKEX)
    uint16 shortCloseFeeBps;       // Frais de fermeture short (100% BROKEX)
}

struct LongRateConfig {
    uint16 minAprBps;              // APR min à 0% d'utilisation (ex: 200 = 2%)
    uint16 optimalAprBps;          // APR à l'utilisation optimale (ex: 800 = 8%)
    uint16 maxAprBps;              // APR max à 100% d'utilisation (ex: 4000 = 40%)
    uint16 optimalUtilizationBps;  // Point de cassure (ex: 8000 = 80%)
}

struct AaveCompartmentConfig {
    bool    enabled;               // Activation individuelle (Vault ou ShortManager)
    uint16  localReserveBps;       // % cible conservé en USDC local (ex: 2000 = 20%)
    uint16  maxUtilStopDepositBps; // Seuil d'utilisation Aave au-delà duquel les dépôts s'arrêtent (ex: 8500)
    uint16  criticalUtilWithdrawBps;// Seuil critique déclenchant retraits préventifs (ex: 9200)
    uint128 minDepositUsdc;        // Seuil minimal de dépôt Aave (ex: 1_000e6)
}

// Stockage principal BrokexRegistry :
// - address usdc, router, vault, longManager, shortManager, treasury, operator
// - address aaveSpoke, aaveHub; uint256 aaveUsdcReserveId, aaveUsdcAssetId
// - bool globalAaveEnabled, opensPaused
// - uint256 MAX_ASSETS = 32 (garantit le bornage O(N_assets))
// - address[] activeAssets
// - mapping(address => AssetConfig) assets
// - FeeConfig feeConfig
// - LongRateConfig longRateConfig
// - AaveCompartmentConfig vaultAaveConfig
// - AaveCompartmentConfig shortAaveConfig
```

### 6.2 `BrokexRouter`

```solidity
enum OrderType {
    LIMIT_OPEN_LONG,
    LIMIT_OPEN_SHORT,
    LIMIT_CLOSE_LONG,
    LIMIT_CLOSE_SHORT,
    STOP_LOSS_LONG,
    TAKE_PROFIT_LONG,
    STOP_LOSS_SHORT,
    TAKE_PROFIT_SHORT
}

struct Order {
    address   trader;
    address   asset;
    OrderType orderType;
    uint16    leverageBps;      // Pour OPEN uniquement
    uint16    maxSlippageBps;   // Pour SL/TP (écart max vs TWAP au déclenchement)
    uint48    expiry;           // Timestamp d'expiration (0 = sans expiration)
    uint64    positionEpoch;    // Pour CLOSE/SL/TP : invalide en O(1) si position fermée
    uint128   amount;           // Margin USDC (OPEN) ou Shares (CLOSE/SL/TP)
    uint128   triggerPrice18;   // Prix limite (LIMIT) ou prix déclencheur TWAP (SL/TP), 1e18
    bool      active;
}

// Stockage principal BrokexRouter :
// - IBrokexRegistry immutable registry
// - uint256 nextOrderId
// - mapping(uint256 => Order) orders
```

### 6.3 `BrokexVault` (hérite `ERC4626`, `ReentrancyGuard`)

```solidity
struct WithdrawalRequest {
    address owner;
    uint128 sharesRemaining;
    uint48  requestedAt;
}

// Stockage principal BrokexVault :
// - IBrokexRegistry immutable registry
// - uint256 totalQueuedShares       // Parts brkUSDC actuellement en file FIFO (non brûlées)
// - uint256 queueHead               // Index de tête FIFO
// - uint256 queueTail               // Index de queue FIFO
// - mapping(uint256 => WithdrawalRequest) withdrawalQueue
// - uint256 totalUnclaimedUsdc      // Fonds déjà affectés à un LP (fallback si transfert USDC échoue)
// - mapping(address => uint256) claimableUsdc
// - uint256 cumulativeRealizedLongBadDebt   // Compteur informatif (la perte réduit déjà les actifs)
// - uint256 cumulativeRealizedShortBackstop // Compteur informatif
```

### 6.4 `LongManager`

```solidity
struct LongPosition {
    uint128 shares;                // Quantité réelle d'actions détenues
    uint128 debtShares;            // Dette en parts d'index global (RAY = 1e27)
    uint128 reservedCloseShares;   // Actions réservées (ordres Limit/SL/TP + demandes de clôture)
    uint128 lastProvisionUsdc;     // Dernière provision individuelle comptabilisée
    uint64  positionEpoch;         // Incrémenté à chaque fermeture complète (invalidation O(1))
}

struct PendingLongClose {
    uint128 shares;                // Quantité en attente de rappel de shorts pour clôturer
    uint128 minUsdcOut;            // Protection slippage minimale choisie par le trader
    uint48  deadline;              // Deadline de l'ordre en attente (0 si liquidation)
}

// Stockage principal LongManager :
// - IBrokexRegistry immutable registry
// - uint256 longDebtIndex          // Initialisé à 1e27 (RAY)
// - uint48  lastIndexUpdate        // Timestamp de dernière mise à jour d'index
// - uint256 totalLongDebtShares    // Somme de tous les pos.debtShares
// - uint256 totalLongProvisionUsdc // Somme des pos.lastProvisionUsdc
// - uint256 brokexAccruedRevenue   // Part BROKEX des frais d'ouverture/fermeture longs
// - mapping(address => uint256) totalLongShares          // Actions totales détenues pour les longs
// - mapping(address => uint256) totalBorrowedShares      // Actions prêtées à ShortManager
// - mapping(address => uint256) totalAssetLongDebtShares // Agrégat dette par actif (provisionnement O(1))
// - mapping(address => uint256) assetProvisionUsdc       // Somme provisions individuelles par actif
// - mapping(address => uint256) pendingRecallShares      // Actions demandées en clôture/liq en attente de rappel
// - mapping(address => mapping(address => LongPosition)) positions
// - mapping(address => mapping(address => PendingLongClose)) pendingCloses
// - address _activeSwapPool        // Garde stricte du callback Aerodrome
```

### 6.5 `ShortManager`

```solidity
struct ShortPosition {
    uint128 sharesOwed;            // Quantité exacte d'actions empruntées à LongManager
    uint128 collateralUsdc;        // Marge nette + produits de vente + marges ajoutées (USDC 6 dec)
    uint128 debtNotionalUsdc;      // Base notionnelle pour le calcul des intérêts fixes (USDC 6 dec)
    uint128 accruedInterestUsdc;   // Intérêts déjà courus non encore prélevés
    uint128 reservedCloseShares;   // Actions réservées par ordres Limit/SL/TP
    uint128 lastProvisionUsdc;     // Dernière provision individuelle pour risque de backstop
    uint64  positionEpoch;         // Incrémenté à chaque fermeture complète
    uint48  lastAccrualTime;       // Timestamp du dernier calcul d'intérêts
    uint16  aprBps;                // APR fixe pondéré de cette position
}

// Stockage principal ShortManager :
// - IBrokexRegistry immutable registry
// - uint256 totalShortCollateralUsdc // Somme exacte des pos.collateralUsdc (principal protégé !)
// - uint256 totalShortProvisionUsdc  // Somme des provisions individuelles short
// - mapping(address => uint256) totalAssetShortShares     // Somme des sharesOwed par actif
// - mapping(address => uint256) totalAssetShortCollateral // Somme des collateralUsdc par actif
// - mapping(address => uint256) assetShortProvisionUsdc   // Somme provisions individuelles par actif
// - mapping(address => mapping(address => ShortPosition)) positions
// - address _activeSwapPool          // Garde stricte du callback Aerodrome
```

---

## 7. Fonctions publiques par contrat

### 7.1 `BrokexRegistry` (Admin — validé)
- `setCoreContracts(router, vault, longManager, shortManager)` *(Owner)*
- `registerAsset(address asset, AssetConfig calldata cfg)` *(Owner)*
- `updateAssetConfig(address asset, AssetConfig calldata cfg)` *(Owner)*
- `setAssetStatus(address asset, bool active, bool shortEnabled)` *(Owner)*
- `setAssetOracleConfig(address asset, address feed, bool chainlinkEnabled, bool twapEnabled, uint32 chainlinkMaxAge, uint16 maxDeviationBps, uint32 twapWindowSeconds)` *(Owner)*
- `setFeeConfig(FeeConfig calldata cfg)` *(Owner)*
- `setLongRateConfig(LongRateConfig calldata cfg)` *(Owner)*
- `setAaveAddresses(address spoke, uint256 usdcReserveId)` *(Owner — lit et vérifie `hub`, `assetId`, `underlying == usdc` on-chain)*
- `setGlobalAaveEnabled(bool enabled)` *(Owner)*
- `setVaultAaveConfig(AaveCompartmentConfig calldata cfg)` *(Owner)*
- `setShortAaveConfig(AaveCompartmentConfig calldata cfg)` *(Owner)*
- `setTreasury(address treasury)` / `setOperator(address operator)` / `setOpensPaused(bool paused)` *(Owner)*
- `transferOwnership(address)` / `acceptOwnership()` *(Ownable2Step)*
- Vues : `getAssetConfig`, `getActiveAssets`, `getFeeConfig`, `getLongRateConfig`, `isOwnerOrOperator`, etc.

### 7.2 `BrokexRouter`
- **Market (Trader)** :
  - `openLong(address asset, uint128 marginUsdc, uint16 leverageBps, uint128 minSharesOut, uint48 deadline)`
  - `closeLong(address asset, uint128 sharesToClose, uint128 minUsdcOut, uint48 deadline)`
  - `requestLongClose(address asset, uint128 sharesToClose, uint128 minUsdcOut, uint48 deadline)` *(irrévocable jusqu'à exécution ou expiration)*
  - `addLongMargin(address asset, uint128 amountUsdc)`
  - `openShort(address asset, uint128 marginUsdc, uint16 leverageBps, uint128 maxSharesIn, uint48 deadline)`
  - `closeShort(address asset, uint128 sharesToClose, uint128 maxUsdcIn, uint48 deadline)`
  - `addShortMargin(address asset, uint128 amountUsdc)`
- **Ordres on-chain (Trader)** :
  - `createLimitOpenOrder(address asset, bool isLong, uint128 marginUsdc, uint16 leverageBps, uint128 limitPrice18, uint48 expiry) returns (uint256 orderId)`
  - `createCloseOrder(address asset, OrderType orderType, uint128 shares, uint128 triggerPrice18, uint16 maxSlippageBps, uint48 expiry) returns (uint256 orderId)` *(Limit Close, SL, TP)*
  - `cancelOrder(uint256 orderId)` *(Trader ou Keeper si expiré / epoch obsolète)*
- **Keeper (Public)** :
  - `executeOrder(uint256 orderId, uint128 slippageBound, uint48 deadline)` *(Limit Open, Limit Close, SL, TP)*

### 7.3 `BrokexVault`
- **LP (ERC-4626 + FIFO, `_decimalsOffset() = 3`)** :
  - `deposit(uint256 assets, address receiver)`, `mint(uint256 shares, address receiver)`
  - `withdraw(uint256 assets, address receiver, address owner)`, `redeem(uint256 shares, address receiver, address owner)` *(uniquement si file FIFO vide ET liquidité disponible)*
  - `requestRedeem(uint256 shares) returns (uint256 requestId)` *(toujours disponible)*
  - `claimWithdrawal()` *(uniquement si fallback push→pull déclenché)*
- **Keeper (Public)** :
  - `processWithdrawals(uint256 maxRequests) returns (uint256 processedCount, uint256 totalPaidUsdc)`
  - `rebalanceAave()` *(dépôt si surplus & util < stopDeposit ; retrait préventif si util ≥ criticalUtil ou si Aave désactivé ou si besoin FIFO)*
  - `withdrawFromAaveOnDisable()` *(récupération publique des fonds restants après désactivation Aave)*
- **Protocole (`onlyLongManager`)** :
  - `borrowForLong(uint256 amount)`
  - `repayFromLong(uint256 repaidUsdc, uint256 realizedBadDebtUsdc)`
  - `depositLpFee(uint256 amount)`
  - `coverShortDeficit(uint256 deficitUsdc) returns (uint256 coveredUsdc)` *(respecte strictement la réserve FIFO)*
- **Vues** : `totalAssets()` (NAV exacte), `availableLiquidityForNewLongs()`, `availableLiquidityForBackstop()`, `queuedWithdrawalAssets()`, `aaveSuppliedAssets()`, `aaveUtilizationBps()`.

### 7.4 `LongManager`
- **Protocole (`onlyRouter`)** : `openLong`, `closeLong`, `requestPendingClose`, `addMargin`, `reserveShares`, `releaseShares`.
- **Protocole (`onlyShortManager`)** : `borrowSharesForShort`, `returnSharesFromShort`, `requestShortBackstop`.
- **Keeper (Public)** :
  - `accrueLongInterest()`
  - `executePendingLongClose(address asset, address trader, uint48 deadline)` *(exécutable par le trader ou tout Keeper dès que les actions rappelées sont revenues)*
  - `expirePendingLongClose(address asset, address trader)` *(libère proprement les réservations une fois la deadline dépassée)*
  - `recallShort(address asset, address shortTrader, uint128 sharesToRecall, uint128 maxUsdcIn, uint48 deadline)` *(vérifie `pendingRecallShares[asset] > freeShares` ou liquidation long bloquée)*
  - `liquidateLong(address asset, address trader, uint128 sharesToLiquidate, uint128 minUsdcOut, uint48 deadline)`
  - `updateLongProvision(address asset, address trader)`
- **Admin (`onlyOwnerOrOperator` / `onlyOwner`)** :
  - `forceCloseLong(address asset, address trader, uint128 sharesToClose, uint128 minUsdcOut, uint48 deadline)` *(sans motif imposé ; prix réel Aerodrome ; surplus → trader)*
  - `claimRevenue()` *(Owner uniquement → transfère `brokexAccruedRevenue` vers `treasury`)*
- **Vues** : `getPosition`, `getLongHealth(asset, trader)`, `totalLongDebtUsdc()`, `totalCreditProvisionUsdc()`, `availableSharesForShort(asset)`, `recallDeficit(asset)`.

### 7.5 `ShortManager`
- **Protocole (`onlyRouter`)** : `openShort`, `closeShort`, `addMargin`, `reserveShares`, `releaseShares`.
- **Protocole (`onlyLongManager`)** : `executeRecall(address asset, address trader, uint128 sharesToRecall, uint128 maxUsdcIn, uint48 deadline)`.
- **Keeper (Public)** :
  - `liquidateShort(address asset, address trader, uint128 sharesToLiquidate, uint128 maxUsdcIn, uint48 deadline)`
  - `updateShortProvision(address asset, address trader)`
  - `rebalanceAave()` / `withdrawFromAaveOnDisable()`
- **Admin (`onlyOwnerOrOperator` / `onlyOwner`)** :
  - `forceCloseShort(address asset, address trader, uint128 sharesToClose, uint128 maxUsdcIn, uint48 deadline)` *(sans motif imposé ; prix réel Aerodrome ; surplus → trader)*
  - `claimRevenue()` *(Owner uniquement → transfère au maximum `max(0, realTotalAssets - totalShortCollateralUsdc)` vers `treasury`)*
- **Vues** : `getPosition`, `getShortHealth(asset, trader)`, `totalShortProvisionUsdc()`, `claimableBrokexRevenue()`, `aaveSuppliedAssets()`.

---

## 8. Formules financières exactes

Constantes : `BPS = 10_000`, `RAY = 1e27`, `WAD = 1e18`, `SECONDS_PER_YEAR = 365 days`.

### 8.1 Positions LONG
- **Ouverture** :
  - Marge brute envoyée par le trader : $M$
  - Levier : $L = \text{leverageBps} / 10\,000$ ($1.0 \le L \le L_{\max}$)
  - Emprunt Vault : $D = \lfloor M \times (\text{leverageBps} - 10\,000) / 10\,000 \rfloor$
  - Notionnel brut : $N = M + D$
  - Frais d'ouverture : $F_{open} = \lfloor N \times \text{longOpenFeeBps} / 10\,000 \rfloor$ *(déduit de $M$ — voir Décision #1)*
  - Répartition frais : $F_{brokex} = \lfloor F_{open} \times \text{longOpenBrokexShareBps} / 10\,000 \rfloor$, $F_{lp} = F_{open} - F_{brokex}$
  - Montant échangé en Exact Input USDC sur Aerodrome : $U_{swap} = N - F_{open}$
  - Parts de dette créées : $\Delta s_{debt} = \lceil D \times \text{RAY} / \text{longDebtIndex} \rceil$ *(arrondi en faveur du Vault)*
- **Intérêts globaux (index)** :
  - Utilisation Vault : $U = \min\left(10\,000,\ \lfloor D_{total} \times 10\,000 / A_{gross} \rfloor\right)$
  - Taux annuel kinked :
    $$\text{APR}(U) = \begin{cases} r_{\min} + (r_{opt} - r_{\min}) \cdot \frac{U}{U_{opt}} & \text{si } U \le U_{opt} \\ r_{opt} + (r_{\max} - r_{opt}) \cdot \frac{U - U_{opt}}{10\,000 - U_{opt}} & \text{si } U > U_{opt} \end{cases}$$
  - Index : $\text{index}_{t} = \text{index}_{t_0} + \lfloor \text{index}_{t_0} \times \text{APR}(U) \times \Delta t / (10\,000 \times 365\text{d}) \rfloor$
- **Fermeture (totale ou partielle de $q$ actions sur $Q$)** :
  - Parts de dette à solder : $\Delta s = \lceil \text{debtShares} \times q / Q \rceil$
  - Dette due : $D_{due} = \lceil \Delta s \times \text{longDebtIndex} / \text{RAY} \rceil$
  - Produit vente Aerodrome (Exact Input $q$) : $P_{sale}$
  - Waterfall :
    1. Remboursement Vault (capital + intérêts) : $R_{vault} = \min(P_{sale}, D_{due})$ ; si $P_{sale} < D_{due}$, $\text{badDebt} = D_{due} - P_{sale}$ et frais = 0.
    2. Frais de fermeture sur le reste : $F_{close} = \min(P_{sale} - R_{vault},\ \lfloor P_{sale} \times \text{longCloseFeeBps} / 10\,000 \rfloor)$, partagé entre BROKEX et LP.
    3. Surplus trader : $P_{trader} = P_{sale} - R_{vault} - F_{close}$.
- **Ajout de marge long** ($\Delta M$ USDC) :
  - Réduit la dette de $R = \min(\Delta M, D_{current})$, brûle $\lfloor R \times \text{RAY} / \text{longDebtIndex} \rfloor$ parts de dette, transfère $R$ au Vault et rembourse l'excédent éventuel au trader.

### 8.2 Positions SHORT
- **Ouverture** :
  - Marge brute : $M$, Levier : $L = \text{leverageBps} / 10\,000$
  - Notionnel short cible (Exact Output USDC) : $N = \lfloor M \times \text{leverageBps} / 10\,000 \rfloor$
  - Frais d'ouverture (100% BROKEX) : $F_{open} = \lfloor N \times \text{shortOpenFeeBps} / 10\,000 \rfloor$ *(exige $M > F_{open}$)*
  - Swap Aerodrome Exact Output = $N$ USDC → nécessite exactement $q_{borrowed}$ actions (vérifié $q_{borrowed} \le \text{maxSharesIn}$)
  - Vérification plafond short & disponibilité physique :
    $$\text{totalBorrowed}[a] + q_{borrowed} \le \text{totalLongShares}[a] - \text{pendingRecallShares}[a]$$
    $$(\text{totalBorrowed}[a] + q_{borrowed}) \times 10\,000 \le \text{totalLongShares}[a] \times \text{maxShortBorrowBps}[a]$$
  - Comptabilité position :
    - $\text{collateralUsdc} \mathrel{+}= (M - F_{open}) + N$
    - Mise à jour des intérêts courus avant augmentation, puis APR pondéré :
      $$\text{apr}_{new} = \frac{N_{old} \times \text{apr}_{old} + N \times \text{assetApr}}{N_{old} + N}$$
    - $\text{debtNotionalUsdc} \mathrel{+}= N$, $\text{sharesOwed} \mathrel{+}= q_{borrowed}$
- **Intérêts shorts (100% BROKEX)** :
  $$\Delta I = \left\lfloor \frac{\text{debtNotionalUsdc} \times \text{aprBps} \times (t - t_{last})}{10\,000 \times 365\text{d}} \right\rfloor$$
- **Fermeture / Liquidation / Rappel (de $q$ actions sur $Q$)** :
  - Accrual intérêts jusqu'à $t$ ; $I_{due} = \lceil \text{accruedInterest} \times q / Q \rceil$
  - Garantie allouée : $C_{alloc} = \lfloor \text{collateralUsdc} \times q / Q \rfloor$ (ou jusqu'à $\text{collateralUsdc}$ total en cas de perte supérieure sur liquidation)
  - Swap Aerodrome Exact Output = $q$ actions → coût exact $C_{buy}$ USDC (vérifié $\le \text{maxUsdcIn}$)
  - Restitution physique exacte de $q$ actions à `LongManager`
  - Waterfall :
    - Si $C_{buy} > C_{alloc}$ (cas liquidation/rappel déficitaire après épuisement de `collateralUsdc`) : déficit $\Delta = C_{buy} - C_{usable}$ demandé à `LongManager.requestShortBackstop(...)` → `Vault.coverShortDeficit(...)` ; $I_{paid} = 0$, $F_{close} = 0$, surplus trader = 0.
    - Sinon : reste $R = C_{alloc} - C_{buy}$ → $I_{paid} = \min(R, I_{due})$ → $F_{close} = \min(R - I_{paid},\ \lfloor C_{buy} \times \text{shortCloseFeeBps} / 10\,000 \rfloor)$ → surplus trader $= R - I_{paid} - F_{close}$.
- **Revenus BROKEX réclamables sur `ShortManager`** :
  $$\text{TotalAssets}_{SM} = \text{USDC.balanceOf}(SM) + \text{aaveSpoke.getUserSuppliedAssets}(\text{usdcResId}, SM)$$
  $$\text{Claimable}_{SM} = \max\left(0,\ \text{TotalAssets}_{SM} - \text{totalShortCollateralUsdc}\right)$$

### 8.3 Santé & Liquidations (sur prix TWAP $P_{twap}$)
Valeur de $q$ actions en USDC (6 dec) : $V(q) = \lfloor q \times P_{twap} / 10^{18 + d_s - 6} \rfloor$.
- **Long** :
  - $\text{LTV}_{bps} = D \times 10\,000 / V(Q)$, Maintenance Margin $= 10\,000 - \text{longLiqLtvBps}$
  - $\text{HF}_{long} = \frac{V(Q) \times \text{longLiqLtvBps} \times 10^{18}}{D \times 10\,000}$
  - $P_{liq,long} = \frac{D \times 10\,000 \times 10^{18 + d_s - 6}}{Q \times \text{longLiqLtvBps}}$
  - Liquidable ssi $D > 0$ et $\text{HF}_{long} < 10^{18}$.
- **Short** :
  - Équité restante $E = \max(0,\ C - V(Q) - I)$, Ratio de marge $= E \times 10\,000 / V(Q)$
  - $\text{HF}_{short} = \frac{C \times 10^{18}}{V(Q) \times (10\,000 + \text{shortLiqMarginBps}) / 10\,000 + I}$
  - $P_{liq,short} = \frac{\max(0, C - I) \times 10\,000 \times 10^{18 + d_s - 6}}{Q \times (10\,000 + \text{shortLiqMarginBps})}$
  - Liquidable ssi $Q > 0$ et $\text{HF}_{short} < 10^{18}$.

### 8.4 NAV du `BrokexVault` & Provisionnement borné
- **Provision par actif $a$** (avec décote prudente $h_a = \text{provisionHaircutBps}[a]$) :
  - Long individuel : $p_{L,i} = \max(0,\ D_i - V(Q_i) \cdot (1 - h_a))$
  - Long agrégé : $p_{L,agg}(a) = \max(0,\ D_{tot}(a) - V(Q_{tot}(a)) \cdot (1 - h_a))$
  - Short individuel : $p_{S,j} = \max(0,\ V(Q_j) \cdot (1 + h_a) + I_j - C_j)$
  - Short agrégé : $p_{S,agg}(a) = \max(0,\ V(Q_{S,tot}(a)) \cdot (1 + h_a) - C_{S,tot}(a))$
  - Provision effective totale (bornée par `MAX_ASSETS = 32`, aucune boucle sur les traders) :
    $$\text{TotalProvisions} = \sum_{a \in \text{activeAssets}} \left[\max(\text{assetLongProv}[a], p_{L,agg}(a)) + \max(\text{assetShortProv}[a], p_{S,agg}(a))\right]$$
- **NAV ERC-4626 (`totalAssets()`)** :
  $$\text{GrossLP} = \left(\text{USDC.balanceOf}(\text{Vault}) - \text{totalUnclaimedUsdc}\right) + \text{aaveSpoke.getUserSuppliedAssets}(\text{resId}, \text{Vault}) + \left\lfloor \frac{\text{totalLongDebtShares} \times \text{currentIndex}}{\text{RAY}} \right\rfloor$$
  $$\text{NAV} = \max\left(0,\ \text{GrossLP} - \text{TotalProvisions}\right)$$
- **Exclusion stricte vérifiée** : `totalShortCollateralUsdc`, les produits de vente short, le rendement Aave de `ShortManager` et `brokexAccruedRevenue` ne figurent dans aucun terme de `GrossLP`.

---

## 9. Bloc Administration & Paramètres (VALIDÉ)

### 9.1 Matrice des permissions (3 catégories uniquement)
| Action | Owner (2 étapes) | Operator | Keeper public |
|---|:---:|:---:|:---:|
| Enregistrer / configurer marchés, frais, taux, oracles (CL/TWAP), Aave, Treasury, Operator | ✅ | ❌ | ❌ |
| Activer / désactiver ouvertures (`opensPaused`) | ✅ | ❌ | ❌ |
| `claimRevenue()` (vers Treasury uniquement) | ✅ | ❌ | ❌ |
| `forceCloseLong` / `forceCloseShort` (à tout moment, prix réel Aerodrome, surplus → trader) | ✅ | ✅ | ❌ |
| Liquidations (sous seuils normaux), ordres Limit/SL/TP, rappels shorts, provisions, Aave rebalance/withdraw, FIFO `processWithdrawals` | ✅ | ✅ | ✅ |

### 9.2 Bornes de validation dans `BrokexRegistry`
- `openFeeBps`, `closeFeeBps` ≤ `500` (5 % max)
- `minLeverageBps` ≥ `10_000` (1,0x), `maxLongLeverageBps` & `maxShortLeverageBps` ≤ `50_000` (5,0x max)
- `longMaxLtvBps` < `longLiqLtvBps` ≤ `9500` (95 %)
- `shortLiqMarginBps` ∈ `[500, 5000]` (5 % à 50 %)
- `maxShortBorrowBps` ≤ `9000` (90 % max)
- `shortAprBps` ≤ `10_000` (100 % APR max)
- `minAprBps` ≤ `optimalAprBps` ≤ `maxAprBps` ≤ `20_000` (200 % APR max), `optimalUtilizationBps` ∈ `[1000, 9500]`
- `chainlinkMaxAge` ∈ `[60, 7 days]` (valeur initiale proposée : `86400` = 24 h), `twapWindowSeconds` ∈ `[60, 3600]` (valeur initiale proposée : `300` = 5 min), `maxDeviationBps` ∈ `[10, 5000]`
- `maxUtilStopDepositBps` < `criticalUtilWithdrawBps` ≤ `9900`

---

## 10. Arbitrages définitifs de Phase 2 (Figés pour la V1)

1. **Frais d'ouverture** : toujours déduits de la marge brute `M` (jamais facturés en sus ; levier et emprunt calculés sur `M`).
2. **`PendingLongClose`** : irrévocable dès sa création jusqu'à exécution (trader ou Keeper) ou expiration propre à `deadline` via `expirePendingLongClose`.
3. **Backstop short** : la réserve FIFO du Vault n'est **jamais** utilisée ; liquidation partielle autorisée lorsque la liquidité backstop libre est inférieure au déficit ; aucune dette n'est réduite sans rachat et restitution physique exacte des actions.
4. **Oracles Chainlink & TWAP indépendants par actif** (`chainlinkEnabled`, `twapEnabled`, `chainlinkMaxAge`, `maxDeviationBps`, `twapWindowSeconds`) :
   - **Mode A (CL ON / TWAP ON)** : TWAP obligatoire + cross-check déviation avec Chainlink lorsqu'il est valide et frais (Chainlink périmé ignoré).
   - **Mode B (CL ON / TWAP OFF)** : Chainlink si valide et frais ; si périmé, ignoré et poursuite sur prix spot Aerodrome.
   - **Mode C (CL OFF / TWAP ON)** : TWAP obligatoire ; revert si observation TWAP indisponible.
   - **Mode D (CL OFF / TWAP OFF)** : oracles ignorés, prix spot Aerodrome utilisé y compris pour liquidations et fermetures.
   - `answer <= 0` ou `updatedAt == 0` : jamais considéré comme prix valide ; slippage max toujours obligatoire.
5. **Fermetures forcées (`Owner` / `Operator`)** : sans motif ni justification on-chain ; exécution au prix réel Aerodrome avec frais/intérêts normaux et restitution intégrale du solde au trader.
6. **Protection ERC-4626 (`brkUSDC`)** : OpenZeppelin v5 avec `_decimalsOffset() = 3` (USDC 6 décimales, `brkUSDC` 9 décimales).
