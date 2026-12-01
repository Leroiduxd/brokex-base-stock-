# BROKEX V1 — Liquidations, Rappels et Fermetures Forcées (`LIQUIDATIONS.md`)

---

## 1. Métriques de risque et liquidations LONG

Calculées sur le prix de risque $P$ renvoyé par `BrokexRegistry.getRiskPrice18(asset)` selon le mode oracle configuré.
Valeur de la position : $V = \lfloor Q \times P / 10^{18 + d_s - 6} \rfloor$. Dette courante : $D = \lceil \text{debtShares} \times \text{index} / \text{RAY} \rceil$.

| Métrique | Formule |
|---|---|
| **LTV (bps)** | $D \times 10\,000 / V$ (0 si $D = 0$) |
| **Maintenance Margin (bps)** | $10\,000 - \text{longLiqLtvBps}$ |
| **Health Factor (WAD `1e18`)** | $\frac{V \times \text{longLiqLtvBps} \times 10^{18}}{D \times 10\,000}$ (`type(uint256).max` si $D = 0$) |
| **Prix de liquidation (`1e18`)** | $\left\lceil \frac{D \times 10\,000 \times 10^{18 + d_s - 6}}{Q \times \text{longLiqLtvBps}} \right\rceil$ |
| **Condition de liquidation** | $D > 0$ ET $\text{HF}_{long} < 10^{18}$ ($\iff \text{LTV} > \text{longLiqLtvBps}$) |

- **Fonction Keeper publique** : `LongManager.liquidateLong(asset, trader, sharesToLiquidate, minUsdcOut, deadline)`.
- `sharesToLiquidate == 0` exécute une **liquidation totale** par défaut ; une valeur partielle est acceptée si nécessaire.
- **Aucune pénalité de liquidation supplémentaire** : seuls les frais de fermeture normaux s'appliquent et le solde restant revient intégralement au trader.
- Si les actions physiques du long sont prêtées à des shorts, un Keeper appelle d'abord `LongManager.recallShortForLiquidation(asset, longTrader, shortTrader, sharesToRecall, maxUsdcIn, deadline)`.

---

## 2. Métriques de risque et liquidations SHORT

Valeur de rachat au prix de risque $P$ : $V = \lceil Q \times P / 10^{18 + d_s - 6} \rceil$.
Garantie totale : $C = \text{collateralUsdc}$. Intérêts courus : $I$.

| Métrique | Formule |
|---|---|
| **Équité restante** | $E = \max(0,\ C - V - I)$ |
| **Ratio de marge (bps)** | $E \times 10\,000 / V$ |
| **Health Factor (WAD `1e18`)** | $\frac{C \times 10^{18}}{\lceil V \times (10\,000 + \text{shortLiqMarginBps}) / 10\,000 \rceil + I}$ |
| **Prix de liquidation (`1e18`)** | $\left\lfloor \frac{\max(0, C - I) \times 10\,000 \times 10^{18 + d_s - 6}}{Q \times (10\,000 + \text{shortLiqMarginBps})} \right\rfloor$ |
| **Condition de liquidation** | $Q > 0$ ET $\text{HF}_{short} < 10^{18}$ |

- **Fonction Keeper publique** : `ShortManager.liquidateShort(asset, trader, sharesToLiquidate, maxUsdcIn, deadline)`.
- **Protection stricte de la réserve FIFO en cas de mauvaise dette short** :
  1. Les garanties du short (`pos.collateralUsdc`) sont utilisées en premier.
  2. Si $C_{buy} > C$, seul l'excédent de liquidité **hors réserve FIFO** du Vault peut être sollicité via `LongManager.requestShortBackstop`.
  3. Si la liquidité backstop libre est insuffisante pour une liquidation totale, le Keeper peut exécuter une **liquidation partielle** (`sharesToLiquidate < pos.sharesOwed`).
  4. Aucune dette en actions n'est jamais réduite sans rachat Exact Output et restitution physique réelle à `LongManager`.

---

## 3. Rappels de shorts (`PendingLongClose` & `recallShort`)

1. Si un long veut fermer $q$ actions mais `freeShares < q`, le trader appelle `BrokexRouter.requestLongClose(asset, q, minUsdcOut, deadline)`.
2. La demande `PendingLongClose` est **irrévocable** jusqu'à :
   - Son exécution par le trader ou tout Keeper via `LongManager.executePendingLongClose(asset, trader, deadline)` dès que les actions sont revenues ;
   - Ou son expiration propre après `deadline` via `LongManager.expirePendingLongClose(asset, trader)` (libère `reservedCloseShares` et `pendingRecallShares`).
3. Tant que `LongManager.recallDeficit(asset) > 0`, tout Keeper choisit librement les positions short à rappeler (pas de FIFO imposé sur les rappels) via `LongManager.recallShort(asset, shortTrader, sharesToRecall, maxUsdcIn, deadline)`.

---

## 4. Fermetures forcées (`Owner` et `Operator`)

Conformément aux décisions validées de Phase 2 :
- `LongManager.forceCloseLong(asset, trader, sharesToClose, minUsdcOut, deadline)`
- `ShortManager.forceCloseShort(asset, trader, sharesToClose, maxUsdcIn, deadline)`

Propriétés garanties on-chain :
- Appelables à tout moment par `Owner` ou `Operator` (total ou partiel, **aucun motif ou justification stocké**).
- Exécution obligatoirement au **prix réel obtenu sur la pool Aerodrome CL** (impossible de fixer un prix arbitraire).
- Application des frais, intérêts et remboursements de dette standards.
- Restitution **intégrale du solde restant directement au wallet du trader** (impossible pour `Owner` ou `Operator` de s'approprier les fonds).
