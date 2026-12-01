# BROKEX V1 — Comptabilité Financière Exacte (`ACCOUNTING.md`)

Constantes : `BPS = 10_000`, `WAD = 1e18`, `RAY = 1e27`, `SECONDS_PER_YEAR = 365 days`.
Décimales : USDC = `6`, `brkUSDC` = `9` (`_decimalsOffset() = 3`), actions tokenisées Coinbase (`NVDAc`, `AAPLc`, `MSFTc`...) = `8` (lues dynamiquement).

---

## 1. Règle des frais d'ouverture (Validée)

Les frais d'ouverture sont **toujours déduits de la marge brute `M`**, jamais facturés en supplément. Le levier `L = leverageBps / 10_000` et le prêt Vault sont calculés sur `M`.

### Long
- Emprunt Vault : $D = \lfloor M \times (\text{leverageBps} - 10\,000) / 10\,000 \rfloor$
- Notionnel brut : $N = M + D$
- Frais d'ouverture : $F_{open} = \lfloor N \times \text{longOpenFeeBps} / 10\,000 \rfloor$ (exige $M > F_{open}$)
- Répartition : $F_{brokex} = \lfloor F_{open} \times \text{longOpenBrokexShareBps} / 10\,000 \rfloor$, $F_{lp} = F_{open} - F_{brokex}$
- Montant échangé en Exact Input USDC sur Aerodrome : $U_{swap} = N - F_{open}$
- Parts de dette créées : $\Delta s_{debt} = \lceil D \times \text{RAY} / \text{longDebtIndex} \rceil$ (arrondi supérieur en faveur du Vault)

### Short
- Notionnel cible Exact Output USDC : $N = \lfloor M \times \text{leverageBps} / 10\,000 \rfloor$
- Frais d'ouverture (100 % BROKEX) : $F_{open} = \lfloor N \times \text{shortOpenFeeBps} / 10\,000 \rfloor$ (exige $M > F_{open}$)
- Garantie ajoutée à la position : $\Delta C = (M - F_{open}) + N$
- `ShortManager` conserve $F_{open}$ en dehors de `totalShortCollateralUsdc` (immédiatement réclamable par `Owner` vers `Treasury`).

---

## 2. Intérêts Longs (Index Global — 100 % LP)

Utilisation du Vault :
$$U = \min\left(10\,000,\ \left\lfloor \frac{D_{total} \times 10\,000}{\text{idle}_{Vault} + \text{aave}_{Vault} + D_{total}} \right\rfloor\right)$$

Courbe de taux kinked :
$$\text{APR}(U) = \begin{cases} r_{\min} + \left\lfloor (r_{opt} - r_{\min}) \cdot \frac{U}{U_{opt}} \right\rfloor & U \le U_{opt} \\ r_{opt} + \left\lfloor (r_{\max} - r_{opt}) \cdot \frac{U - U_{opt}}{10\,000 - U_{opt}} \right\rfloor & U > U_{opt} \end{cases}$$

Évolution de l'index global (`longDebtIndex`, initialisé à `1e27`) :
$$\text{index}_{t} = \text{index}_{t_0} + \left\lfloor \frac{\text{index}_{t_0} \times \text{APR}(U) \times (t - t_0)}{10\,000 \times 365\text{d}} \right\rfloor$$

Dette individuelle : $D_i = \lceil \text{debtShares}_i \times \text{longDebtIndex} / \text{RAY} \rceil$.

---

## 3. Intérêts Shorts (Taux Fixe Pondéré — 100 % BROKEX)

- À l'ouverture : `pos.aprBps = cfg.shortAprBps`, `pos.debtNotionalUsdc = N`.
- Accumulation à chaque interaction :
  $$\Delta I = \left\lfloor \frac{\text{debtNotionalUsdc} \times \text{aprBps} \times (t - t_{last})}{10\,000 \times 365\text{d}} \right\rfloor$$
- À l'augmentation de position par un nouveau notionnel $N_{add}$ au taux courant $r_{curr}$ (après accrual de l'historique sans rétroactivité) :
  $$\text{apr}_{new} = \left\lfloor \frac{\text{debtNotionalUsdc} \times \text{apr}_{old} + N_{add} \times r_{curr}}{\text{debtNotionalUsdc} + N_{add}} \right\rfloor$$

---

## 4. Cascade de règlement (Waterfall) aux fermetures

### Fermeture Long (de $q$ actions sur $Q$)
1. Parts de dette soldées : $\Delta s = \lceil \text{debtShares} \times q / Q \rceil$ ; dette due $D_{due} = \lceil \Delta s \times \text{index} / \text{RAY} \rceil$.
2. Produit de vente réel Aerodrome (Exact Input $q$) : $P_{sale}$.
3. **Priorité 1 — Vault (capital + intérêts)** : $R_{vault} = \min(P_{sale}, D_{due})$ ; mauvaise dette $\text{badDebt} = D_{due} - R_{vault}$.
4. **Priorité 2 — Frais de fermeture** : $F_{close} = \min(P_{sale} - R_{vault},\ \lfloor P_{sale} \times \text{longCloseFeeBps} / 10\,000 \rfloor)$, répartis entre BROKEX et LP.
5. **Priorité 3 — Surplus trader** : $P_{trader} = P_{sale} - R_{vault} - F_{close}$.

### Fermeture Short (de $q$ actions sur $Q$)
1. Rachat Exact Output sur Aerodrome de $q$ actions pour un coût réel $C_{buy}$ USDC ; restitution physique exacte de $q$ actions à `LongManager` avant toute réduction de dette.
2. Garantie proportionnelle allouée : $C_{alloc} = \lfloor C \times q / Q \rfloor$ ; intérêts proportionnels : $I_{due} = \lceil I \times q / Q \rceil$.
3. Si $C_{buy} > C$ (déficit short réel après épuisement des garanties) :
   - Demande de backstop $\Delta = C_{buy} - C$ via `LongManager.requestShortBackstop` → `BrokexVault.coverShortDeficit` (sans jamais entamer la réserve FIFO).
   - $I_{paid} = 0$, $F_{close} = 0$, surplus trader $= 0$.
4. Sinon si $C_{buy} < C_{alloc}$ :
   - $R = C_{alloc} - C_{buy}$ → $I_{paid} = \min(R, I_{due})$ → $F_{close} = \min(R - I_{paid},\ \lfloor C_{buy} \times \text{shortCloseFeeBps} / 10\,000 \rfloor)$ → surplus trader $= R - I_{paid} - F_{close}$.

---

## 5. NAV du Vault (`totalAssets()`), Provisionnement borné et Isolation

### Provisionnement sans boucle sur les traders ($O(N_{\text{actifs}})$, $N_{\text{actifs}} \le 32$)
Avec décote prudente $h_a = \text{provisionHaircutBps}[a]$ et prix de risque $P_a$ :
- Long individuel (mis à jour à chaque action et permissionless via `updateLongProvision`) :
  $$p_{L,i} = \max(0,\ D_i - V(Q_i) \cdot (1 - h_a))$$
- Long agrégé par actif :
  $$p_{L,agg}(a) = \max(0,\ D_{tot}(a) - V(Q_{tot}(a)) \cdot (1 - h_a))$$
- Short individuel & agrégé (risque de backstop) :
  $$p_{S,j} = \max(0,\ V(Q_j) \cdot (1 + h_a) + I_j - C_j), \qquad p_{S,agg}(a) = \max(0,\ V(Q_{S,tot}(a)) \cdot (1 + h_a) - C_{S,tot}(a))$$
- Provision totale :
  $$\text{TotalProvisions} = \sum_{a \in \text{activeAssets}} \left[\max(\text{assetLongProv}[a], p_{L,agg}(a)) + \max(\text{assetShortProv}[a], p_{S,agg}(a))\right]$$

### NAV LP (`BrokexVault.totalAssets()`)
$$\text{NAV} = \max\left(0,\ (\text{USDC}_{Vault} - \text{totalUnclaimedUsdc}) + \text{Aave}_{Vault} + \left\lfloor \frac{\text{totalLongDebtShares} \times \text{index}}{\text{RAY}} \right\rfloor - \text{TotalProvisions}\right)$$

### Isolation absolue des revenus BROKEX
- Sur `LongManager` : `brokexAccruedRevenue` accumule uniquement la part BROKEX des frais longs ; jamais inclus dans la NAV du Vault.
- Sur `ShortManager` :
  $$\text{Claimable}_{SM} = \max\left(0,\ \text{USDC}_{SM} + \text{Aave}_{SM} - \text{totalShortCollateralUsdc}\right)$$
  Il est mathématiquement impossible de réclamer un seul wei du principal des garanties shorts.

---

## 6. Répartition complète des flux de revenus

| Flux | Part BROKEX (Treasury) | Part LP (`BrokexVault`) |
|---|---:|---:|
| Frais d'ouverture long | Configurable (`longOpenBrokexShareBps`) | Solde (`10_000 - part`) |
| Frais de fermeture long | Configurable (`longCloseBrokexShareBps`) | Solde (`10_000 - part`) |
| Frais d'ouverture short | **100 %** | 0 % |
| Frais de fermeture short | **100 %** | 0 % |
| Intérêts longs | 0 % | **100 %** |
| Intérêts shorts | **100 %** | 0 % |
| Rendement Aave V4 (`BrokexVault`) | 0 % | **100 %** |
| Rendement Aave V4 (`ShortManager`) | **100 %** | 0 % |
| Pénalité de liquidation supplémentaire | **0 %** (frais de fermeture classiques uniquement) | **0 %** |
