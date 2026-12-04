# BROKEX V1 — Guide & Journal de Déploiement Base Mainnet (V1 LONG ONLY — NVDAc)

---

## 0. Déploiement Officiel Base Mainnet (Chain ID `8453`) — Vérifié sur BaseScan

- **Deployer / Owner / Treasury (Ledger)** : `0x22249D0e6c013aa6d7E183b56e9f31835c763Ce6`
- **Operator** : `0x0000000000000000000000000000000000000000`

| Contrat | Adresse Base Mainnet | Statut BaseScan |
|---|---|---|
| **`BrokexRegistry`** | `0x9fF053AD0A45AD2E237bc7E203eaa272D231F298` | Verified (`Pass - Verified`) |
| **`BrokexVault`** | `0x7a463b9fB2488c485ee494b43fFDf20448F89148` | Verified (`Pass - Verified`) |
| **`BrokexRouter`** | `0xCC3841B1F06105614F8FCB21911f311348Fb1d26` | Verified (`Pass - Verified`) |
| **`LongManager`** | `0x9fa2C73dD528Fd8A448ea8aE282b304cf8f7D24e` | Verified (`Pass - Verified`) |
| **`ShortManager`** | `0x9Dbc429A4E0B5C45F6b1Df10fD6eD496028148b2` | Verified (`Pass - Verified`) |

---

## 1. Architecture & Périmètre du Premier Déploiement

Ce premier déploiement sur **Base Mainnet (Chain ID `8453`)** active un périmètre volontairement minimal :

- **Marché unique enregistré** : `NVDAc` (`0xb20000000000000000000078ee7ce2fE4908108C`).
- **Trading LONG** : activé (`1.0x` à `2.0x` max, LTV max d'ouverture `60 %`, LTV de liquidation `80 %`).
- **Trading SHORT** : **totalement désactivé** (`ShortManager` déployé pour préserver le câblage à 5 contrats, mais `shortEnabled = false` et `maxShortBorrowBps = 0` — toute ouverture ou ordre short revert `ShortNotEnabled()`).
- **Aave V4** : **totalement désactivé** (`globalAaveEnabled = false`, `aaveSpoke = address(0)`, `aaveHub = address(0)`, `vaultAave.enabled = false`, `shortAave.enabled = false`, `setAaveAddresses` non appelé).
- **Oracle (Mode A unifié)** : Aerodrome TWAP `300s` comme prix de risque autoritaire, vérifié par Chainlink NVDA 24/7 (`chainlinkMaxAge = 86400`, `maxDeviationBps = 200`). *(Note : dans la version simplifiée actuelle de `BrokexTypes.AssetConfig`, les anciens flags `chainlinkEnabled`/`twapEnabled` ont été supprimés au profit du Mode A unifié, actif automatiquement dès que `chainlinkFeed != address(0)`.)*

---

## 2. Gestion des 2 Wallets & Permissions

| Rôle | Adresse / Env Var | Droits On-Chain |
|---|---|---|
| **Wallet 1 — Owner / Deployer / Treasury** | `OWNER_ADDRESS` = `TREASURY_ADDRESS` | Déploie les 5 contrats, possède `BrokexRegistry` (`Ownable2Step`), reçoit 100 % des revenus BROKEX, modifie les paramètres admin, pause les ouvertures, force-close en urgence. `operator` est explicitement fixé à `address(0)`. |
| **Wallet 2 — Keeper** | `KEEPER_ADDRESS` | Utilisé uniquement pour le bot externe off-chain. **Aucun droit admin** (`isOwnerOrOperator(keeper) == false` tant que `keeper != owner`). Exécute les fonctions permissionless : `liquidateLong`, `processWithdrawals`, `executeOrder`, `cancelOrder` (expiré), `accrueLongInterest`. *(Note : les anciennes fonctions de mise à jour des provisions ont été supprimées lors de la simplification NAV sans provisions.)* |

---

## 3. Adresses Externes Base Mainnet Vérifiées (`chainId = 8453`)

| Actif / Service | Adresse | Vérification Live RPC |
|---|---|---|
| **USDC** | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | `decimals() == 6` |
| **NVDAc** | `0xb20000000000000000000078ee7ce2fE4908108C` | `decimals() == 8`, `"NVIDIA Corporation"` / `"NVDAc"` *(voir §5 sur le prédeploy `0xef`)* |
| **Pool Aerodrome CL NVDAc/USDC** | `0x853F5f1B92b16714Fe6CDA67CAad0856B83C7ab9` | `token0 == USDC`, `token1 == NVDAc`, `observationCardinality == 8000` |
| **Feed Chainlink NVDA (24/7)** | `0x48D9731AF6cc55b879FE76a4Bd1A6c2C0bDaf944` | `decimals() == 8`, flux actif 24/7 |

---

## 4. Récapitulatif des Paramètres Initiaux

### Frais (`FeeConfig`)
- `longOpenFeeBps = 10` (`0.10 %`, partagé `5000 bps` = 50 % BROKEX / 50 % LP)
- `longCloseFeeBps = 10` (`0.10 %`, partagé `5000 bps` = 50 % BROKEX / 50 % LP)
- `shortOpenFeeBps = 10`, `shortCloseFeeBps = 10`

### Courbe d'intérêts LONG (`LongRateConfig`)
- `minAprBps = 200` (`2.00 %`)
- `optimalAprBps = 800` (`8.00 %`)
- `maxAprBps = 4000` (`40.00 %`)
- `optimalUtilizationBps = 8000` (`80.00 %`)

### Marché NVDAc (`AssetConfig`)
- `chainlinkMaxAge = 86400` (`24 h`), `twapWindowSeconds = 300` (`5 min`), `maxDeviationBps = 200` (`2.00 %`)
- `minLeverageBps = 10000` (`1.0x`), `maxLongLeverageBps = 20000` (`2.0x`)
- `longMaxLtvBps = 6000` (`60 %`), `longLiqLtvBps = 8000` (`80 %`)
- `maxLiquidationSlippageBps = 500` (`5.00 %`, dans les bornes contractuelles `[10, 5000]`)
- Garde-fous SHORT imposés par `_validateRiskBounds` : `shortEnabled = false`, `maxShortBorrowBps = 0`, `maxShortLeverageBps = 10000`, `shortLiqMarginBps = 1500`, `shortAprBps = 0`

### Aave V4 (`AaveCompartmentConfig` & global)
- `setAaveAddresses(...)` : **non appelé** (`aaveSpoke == address(0)`, `aaveHub == address(0)`)
- `setGlobalAaveEnabled(false)`
- `setVaultAaveConfig({ enabled: false, localReserveBps: 10000, maxUtilStopDepositBps: 8500, criticalUtilWithdrawBps: 9200, minDepositUsdc: 0 })`
- `setShortAaveConfig({ enabled: false, localReserveBps: 10000, maxUtilStopDepositBps: 8500, criticalUtilWithdrawBps: 9200, minDepositUsdc: 0 })`

---

## 5. Notes Critiques Avant Exécution (Détectées Pendant les Tests)

1. **Comportement `0xef` de `NVDAc` (`0xb200...08C`) dans Foundry `revm`** :
   - Sur Base Mainnet, `NVDAc` est un token prédeploy natif Base : `cast call ... decimals()` retourne bien `8` sur le RPC Base, mais `eth_getCode` retourne la sentinelle d'un octet `0xef`.
   - Conséquence dans Foundry (`0.3.0`) : lors du premier passage de `run()`, notre script détecte `0xef` localement et installe un shim en mémoire locale **uniquement pour la simulation** (jamais diffusé on-chain). En revanche, lors de la *deuxième passe* de rejeu automatique de `forge script` (sans `--skip-simulation`), `revm` rejoue `registerAsset(NVDAc)` sur le fork propre et échoue sur `OpcodeNotFound`.
   - **Solution sûre en 2 étapes** (recommandée) :
     - **Étape A (`runCoreOnly()`)** : déploie les 5 contrats et applique toute la config (wiring, frais, taux, Aave OFF) avec **simulation de rejeu Foundry complète activée**.
     - **Étape B (`runRegisterNvdacOnly()` ou `cast send`)** : enregistre `NVDAc` sur le `BrokexRegistry` déjà déployé avec `--skip-simulation` (après vérification `cast call 0xb200...08C "decimals()(uint8)"`).
2. **Limite de gaz du simulateur Foundry (`40M` Base vs script complet)** :
   - Le contrat `DeployBaseMainnet` embarque les 5 initcodes (~23,25 M gas d'instanciation locale) + les 5 déploiements (~18,8 M gas), soit ~42 M gas cumulés dans le simulateur local alors que Base limite un bloc à `40M` gas (et chaque transaction réelle on-chain ne coûte que `2,8 M` à `4,4 M` gas, bien sous le plafond EIP-7825 de `16,77 M`).
   - Passer `--gas-limit 18446744073709551615` sur `forge script` résout ce plafond de simulation locale sans affecter les limites des transactions diffusées.

---

## 6. Commandes Exactes (Préparation, Simulation, Déploiement, Reprise)

### Étape 0 — Préparer `.env` et vérifier les prérequis
```bash
cp .env.example .env
# Renseigner PRIVATE_KEY, OWNER_ADDRESS (= signer de PRIVATE_KEY), TREASURY_ADDRESS, KEEPER_ADDRESS, BASESCAN_API_KEY
set -a && source .env && set +a

# Vérifier live Base RPC (chainId 8453, decimals NVDAc = 8, feed Chainlink frais)
cast chain-id --rpc-url "$BASE_RPC_URL"
cast call 0xb20000000000000000000078ee7ce2fE4908108C "decimals()(uint8)" --rpc-url "$BASE_RPC_URL"
```

### Étape 1 — Lancer la batterie complète de tests (local + fork Base)
```bash
forge test --match-contract DeployBaseMainnetTest --fork-url "$BASE_RPC_URL" --gas-limit 18446744073709551615 -vv
```

### Étape 2 — Simulation complète à blanc (`DRY-RUN`, aucune transaction envoyée)
```bash
# Simulation complète avec rejeu exact des 11 transactions core (compatible --ledger --sender) :
forge script script/DeployBaseMainnet.s.sol:DeployBaseMainnet \
  --sig "runCoreOnly()" \
  --rpc-url "$BASE_RPC_URL" \
  --sender "$OWNER_ADDRESS" \
  --gas-limit 18446744073709551615 -vv

# Simulation complète de bout en bout (incluant registerAsset(NVDAc) via shim revm local) :
forge script script/DeployBaseMainnet.s.sol:DeployBaseMainnet \
  --rpc-url "$BASE_RPC_URL" \
  --sender "$OWNER_ADDRESS" \
  --gas-limit 18446744073709551615 \
  --skip-simulation -vv
```

### Étape 3 — Déploiement réel sur Base Mainnet avec Ledger (`--ledger --sender`)

#### Option recommandée (2 étapes : rejeu simulé sur le Core + enregistrement NVDAc)
```bash
# 3A. Déployer les 5 contrats + wiring + frais + intérêts + Aave OFF (avec simulation complète)
forge script script/DeployBaseMainnet.s.sol:DeployBaseMainnet \
  --sig "runCoreOnly()" \
  --rpc-url "$BASE_RPC_URL" \
  --ledger --sender "$OWNER_ADDRESS" \
  --gas-limit 18446744073709551615 \
  --broadcast --verify --etherscan-api-key "$BASESCAN_API_KEY"

# Récupérer les 5 adresses depuis broadcast/DeployBaseMainnet.s.sol/8453/runCoreOnly-latest.json
# puis les renseigner dans .env : EXISTING_REGISTRY, EXISTING_VAULT, EXISTING_ROUTER, EXISTING_LONG_MANAGER, EXISTING_SHORT_MANAGER
set -a && source .env && set +a

# 3B. Enregistrer NVDAc sur le Registry déjà déployé (skip-simulation requis pour le prédeploy 0xef)
forge script script/DeployBaseMainnet.s.sol:DeployBaseMainnet \
  --sig "runRegisterNvdacOnly()" \
  --rpc-url "$BASE_RPC_URL" \
  --ledger --sender "$OWNER_ADDRESS" \
  --gas-limit 18446744073709551615 \
  --skip-simulation \
  --broadcast
```

#### Option alternative (1 commande Ledger)
```bash
forge script script/DeployBaseMainnet.s.sol:DeployBaseMainnet \
  --rpc-url "$BASE_RPC_URL" \
  --ledger --sender "$OWNER_ADDRESS" \
  --gas-limit 18446744073709551615 \
  --skip-simulation \
  --broadcast --verify --etherscan-api-key "$BASESCAN_API_KEY"
```

---

## 7. Stratégie de Reprise en Cas d'Échec Partiel

Si une transaction échoue en cours de route (ex. coupure RPC ou nonce désynchronisé après déploiement de `BrokexRegistry` et `BrokexVault`) :
1. Récupérer l'état déjà diffusé dans `broadcast/DeployBaseMainnet.s.sol/8453/run-latest.json` (ou `runCoreOnly-latest.json`).
2. Renseigner uniquement les contrats déjà déployés on-chain dans `.env` (`EXISTING_REGISTRY=...`, `EXISTING_VAULT=...`, etc. — laisser vides ceux non encore déployés).
3. Vérifier le script avant reprise :
   - Le script contrôle `code.length > 0`, `usdc()`, `owner()`, `operator() == address(0)` et `contract.registry() == EXISTING_REGISTRY` avant toute nouvelle transaction.
   - Le câblage `setCoreContracts`, la config Aave/frais/taux et `registerAsset(NVDAc)` sont idempotents (si `NVDAc` est déjà enregistré, il utilise `updateAssetConfig`).
4. Relancer la même commande `forge script` avec `--resume` (pour des transactions signées en attente) ou avec les variables `EXISTING_*` renseignées.
