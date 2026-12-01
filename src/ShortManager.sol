// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IAerodromeCLPool, IUniswapV3SwapCallback} from "./interfaces/IAerodromeCLPool.sol";
import {IBrokexRegistry} from "./interfaces/IBrokexRegistry.sol";
import {ILongManager} from "./interfaces/ILongManager.sol";
import {AaveV4Helper} from "./libraries/AaveV4Helper.sol";
import {AerodromeLib} from "./libraries/AerodromeLib.sol";
import {BrokexTypes} from "./libraries/BrokexTypes.sol";

/// @title ShortManager
/// @notice Manages cumulative short positions, Aerodrome Exact Output swaps, isolated short collateral USDC,
///         independent Aave V4 USDC yield compartment (yield 100% BROKEX), per-position fixed/weighted APR
///         (100% BROKEX), liquidations, recalls via LongManager, and owner/operator forced closures.
///         NEVER calls BrokexVault directly; any verified short backstop goes exclusively through LongManager.
contract ShortManager is IUniswapV3SwapCallback, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IBrokexRegistry public immutable registry;
    IERC20 public immutable usdc;

    // Exact sum of all active short positions' collateralUsdc (trader principal strictly protected from revenue claims)
    uint256 public totalShortCollateralUsdc;

    // Provisioning aggregates (O(1) per position update, O(N_assets) bounded)
    uint256 public totalIndividualShortProvisionUsdc;
    mapping(address => uint256) public totalAssetShortShares;
    mapping(address => uint256) public totalAssetShortCollateral;
    mapping(address => uint256) public assetShortProvisionUsdc;

    mapping(address => mapping(address => BrokexTypes.ShortPosition)) private _positions;

    // Strict Aerodrome CL swap callback context
    struct SwapContext {
        address pool;
        address asset;
        address trader;
        bool isOpen;
        bool allowBackstop;
        uint128 sharesToClose;
        uint128 slippageBound; // maxSharesIn on open, maxUsdcIn on close
        uint256 positionCollateralAvailable;
        uint256 actualStockAmount;
        uint256 actualUsdcCost;
        uint256 backstopUsed;
    }

    SwapContext private _swapCtx;

    // --- Events ---
    event ShortOpened(
        address indexed trader,
        address indexed asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint256 notionalUsdc,
        uint128 sharesBorrowed,
        uint256 openFeeUsdc,
        uint16 aprBps,
        uint256 execPrice18
    );
    event ShortIncreased(
        address indexed trader,
        address indexed asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint256 notionalUsdc,
        uint128 sharesBorrowed,
        uint256 openFeeUsdc,
        uint16 newWeightedAprBps,
        uint256 execPrice18
    );
    event ShortClosed(
        address indexed trader,
        address indexed asset,
        uint128 sharesClosed,
        uint256 usdcBuybackCost,
        uint256 interestPaid,
        uint256 closeFeeUsdc,
        uint256 traderPayout,
        uint256 backstopUsed,
        uint256 execPrice18
    );
    event MarginAdded(address indexed trader, address indexed asset, bool isLong, uint256 amountUsdc);
    event Liquidated(
        address indexed trader,
        address indexed asset,
        bool isLong,
        address indexed liquidator,
        uint128 sharesClosed,
        uint256 execPrice18,
        uint256 badDebt
    );
    event AaveDeposited(uint256 amount);
    event AaveWithdrawn(uint256 amount);
    event RevenueClaimed(address indexed treasury, uint256 amount);

    modifier onlyRouter() {
        _checkRouter();
        _;
    }

    modifier onlyLongManager() {
        _checkLongManager();
        _;
    }

    modifier onlyOwner() {
        _checkOwner();
        _;
    }

    modifier onlyOwnerOrOperator() {
        _checkOwnerOrOperator();
        _;
    }

    function _checkRouter() internal view {
        if (msg.sender != registry.router()) revert BrokexTypes.Unauthorized();
    }

    function _checkLongManager() internal view {
        if (msg.sender != registry.longManager()) revert BrokexTypes.Unauthorized();
    }

    function _checkOwner() internal view {
        if (msg.sender != registry.owner()) revert BrokexTypes.Unauthorized();
    }

    function _checkOwnerOrOperator() internal view {
        if (!registry.isOwnerOrOperator(msg.sender)) revert BrokexTypes.Unauthorized();
    }

    constructor(address registry_) {
        if (registry_ == address(0)) revert BrokexTypes.ZeroAddress();
        registry = IBrokexRegistry(registry_);
        usdc = IERC20(registry.usdc());
    }

    // -------------------------------------------------------------------------
    // Router Entrypoints: Open, Close, Add Margin, Reservations
    // -------------------------------------------------------------------------

    struct OpenShortParams {
        address trader;
        address asset;
        uint128 marginUsdc;
        uint16 leverageBps;
        uint128 maxSharesIn;
        uint48 deadline;
    }

    function openShort(
        address trader,
        address asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 maxSharesIn,
        uint48 deadline
    ) external onlyRouter nonReentrant returns (uint128 sharesBorrowed, uint256 execPrice18) {
        return _executeOpenShort(OpenShortParams(trader, asset, marginUsdc, leverageBps, maxSharesIn, deadline));
    }

    function _executeOpenShort(OpenShortParams memory p)
        internal
        returns (uint128 sharesBorrowed, uint256 execPrice18)
    {
        if (block.timestamp > p.deadline) revert BrokexTypes.DeadlineExpired();
        if (registry.opensPaused()) revert BrokexTypes.OpensPaused();
        if (p.maxSharesIn == 0) revert BrokexTypes.ZeroAmount();

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(p.asset);
        if (!cfg.active) revert BrokexTypes.AssetNotActive();
        if (!cfg.shortEnabled) revert BrokexTypes.ShortNotEnabled();
        if (p.leverageBps < cfg.minLeverageBps || p.leverageBps > cfg.maxShortLeverageBps) {
            revert BrokexTypes.InvalidLeverage();
        }

        uint256 targetNotionalUsdc = Math.mulDiv(p.marginUsdc, p.leverageBps, BrokexTypes.BPS);
        uint256 openFee = Math.mulDiv(targetNotionalUsdc, registry.getFeeConfig().shortOpenFeeBps, BrokexTypes.BPS);
        if (p.marginUsdc <= openFee) revert BrokexTypes.MarginTooSmallForFee();

        (uint256 stockSold, uint256 usdcProceeds) =
            _swapExactOutputUsdcForShortOpen(cfg, p.asset, p.trader, targetNotionalUsdc, p.maxSharesIn);

        sharesBorrowed = uint128(stockSold);
        execPrice18 = AerodromeLib.calcExecPrice18(usdcProceeds, stockSold, cfg.assetDecimals);
        registry.verifySwapExecution(p.asset, execPrice18);

        _recordShortOpen(p, cfg, openFee, usdcProceeds, sharesBorrowed, execPrice18);
        _syncShortProvision(p.trader, p.asset, cfg);
    }

    function _recordShortOpen(
        OpenShortParams memory p,
        BrokexTypes.AssetConfig memory cfg,
        uint256 openFee,
        uint256 usdcProceeds,
        uint128 sharesBorrowed,
        uint256 execPrice18
    ) internal {
        BrokexTypes.ShortPosition storage pos = _positions[p.trader][p.asset];
        _accruePosition(pos);

        bool isIncrease = pos.sharesOwed > 0;
        if (!isIncrease) {
            pos.positionEpoch++;
            pos.aprBps = cfg.shortAprBps;
            pos.lastAccrualTime = uint48(block.timestamp);
        } else {
            uint256 oldNotional = pos.debtNotionalUsdc;
            uint256 weightedApr =
                (oldNotional * pos.aprBps + usdcProceeds * cfg.shortAprBps) / (oldNotional + usdcProceeds);
            pos.aprBps = uint16(weightedApr);
        }
        uint16 resultingApr = pos.aprBps;

        uint256 addedCollateral = uint256(p.marginUsdc - openFee) + usdcProceeds;
        pos.sharesOwed += sharesBorrowed;
        pos.collateralUsdc += uint128(addedCollateral);
        pos.debtNotionalUsdc += uint128(usdcProceeds);

        totalShortCollateralUsdc += addedCollateral;
        totalAssetShortShares[p.asset] += sharesBorrowed;
        totalAssetShortCollateral[p.asset] += addedCollateral;

        if (isIncrease) {
            emit ShortIncreased(
                p.trader,
                p.asset,
                p.marginUsdc,
                p.leverageBps,
                usdcProceeds,
                sharesBorrowed,
                openFee,
                resultingApr,
                execPrice18
            );
        } else {
            emit ShortOpened(
                p.trader,
                p.asset,
                p.marginUsdc,
                p.leverageBps,
                usdcProceeds,
                sharesBorrowed,
                openFee,
                resultingApr,
                execPrice18
            );
        }
    }

    function closeShort(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 maxUsdcIn,
        uint48 deadline,
        bool fromReservation,
        uint64 expectedEpoch
    ) external onlyRouter nonReentrant returns (uint256 usdcCost, uint256 execPrice18) {
        (usdcCost, execPrice18,) = _closeShortInternal(
            trader, asset, sharesToClose, maxUsdcIn, deadline, false, false, false, fromReservation, expectedEpoch
        );
    }

    function addMargin(address trader, address asset, uint128 amountUsdc) external onlyRouter nonReentrant {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        if (pos.sharesOwed == 0) revert BrokexTypes.InsufficientPosition();

        _accruePosition(pos);
        pos.collateralUsdc += amountUsdc;
        totalShortCollateralUsdc += amountUsdc;
        totalAssetShortCollateral[asset] += amountUsdc;

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        _syncShortProvision(trader, asset, cfg);

        emit MarginAdded(trader, asset, false, amountUsdc);
    }

    function reserveShares(address trader, address asset, uint128 shares)
        external
        onlyRouter
        returns (uint64 positionEpoch)
    {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        if (shares == 0 || shares > pos.sharesOwed - pos.reservedCloseShares) {
            revert BrokexTypes.InsufficientPosition();
        }
        pos.reservedCloseShares += shares;
        return pos.positionEpoch;
    }

    function releaseShares(address trader, address asset, uint128 shares, uint64 expectedEpoch) external onlyRouter {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        if (pos.positionEpoch != expectedEpoch || pos.sharesOwed == 0) return;
        uint128 toRelease = shares > pos.reservedCloseShares ? pos.reservedCloseShares : shares;
        pos.reservedCloseShares -= toRelease;
    }

    // -------------------------------------------------------------------------
    // LongManager-Only Recall Execution
    // -------------------------------------------------------------------------

    function executeRecall(address trader, address asset, uint128 sharesToRecall, uint128 maxUsdcIn, uint48 deadline)
        external
        onlyLongManager
        nonReentrant
        returns (uint128 actualSharesReturned)
    {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        uint128 qty = sharesToRecall > pos.sharesOwed ? pos.sharesOwed : sharesToRecall;
        if (qty == 0) revert BrokexTypes.InsufficientPosition();

        uint256 riskPrice18 = registry.getRiskPrice18(asset);
        uint128 effectiveMaxIn = _boundShortLiqMaxIn(asset, qty, riskPrice18, maxUsdcIn);

        _closeShortInternal(trader, asset, qty, effectiveMaxIn, deadline, false, true, false, false, 0);
        return qty;
    }

    // -------------------------------------------------------------------------
    // Keeper Operations: Liquidations, Provisions, Independent Aave V4 Management
    // -------------------------------------------------------------------------

    /// @notice Permissionless liquidation of an unhealthy short position (full by default, partial allowed).
    ///         Enforces protocol maxLiquidationSlippageBps against risk price; Keeper may pass a stricter maxUsdcIn.
    function liquidateShort(
        address asset,
        address trader,
        uint128 sharesToLiquidate,
        uint128 maxUsdcIn,
        uint48 deadline
    ) external nonReentrant {
        BrokexTypes.ShortHealth memory h = getShortHealth(trader, asset);
        if (!h.liquidatable) revert BrokexTypes.NotLiquidatable();

        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        uint128 qty = sharesToLiquidate == 0 ? pos.sharesOwed : sharesToLiquidate;
        if (qty == 0 || qty > pos.sharesOwed) revert BrokexTypes.InsufficientPosition();

        uint128 effectiveMaxIn = _boundShortLiqMaxIn(asset, qty, h.price18, maxUsdcIn);

        (, uint256 execPrice18, uint256 backstopUsed) =
            _closeShortInternal(trader, asset, qty, effectiveMaxIn, deadline, true, false, false, false, 0);

        emit Liquidated(trader, asset, false, msg.sender, qty, execPrice18, backstopUsed);
    }

    function _boundShortLiqMaxIn(address asset, uint128 qty, uint256 riskPrice18, uint128 keeperMaxIn)
        internal
        view
        returns (uint128)
    {
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        uint256 expectedBuyback = AerodromeLib.sharesToUsdcCeil(qty, riskPrice18, cfg.assetDecimals);
        uint256 protocolMaxIn = Math.mulDiv(
            expectedBuyback, BrokexTypes.BPS + cfg.maxLiquidationSlippageBps, BrokexTypes.BPS, Math.Rounding.Ceil
        );
        if (keeperMaxIn > 0 && keeperMaxIn < protocolMaxIn) return keeperMaxIn;
        return uint128(protocolMaxIn);
    }

    function updateShortProvision(address asset, address trader) external nonReentrant {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        _accruePosition(pos);
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        _syncShortProvision(trader, asset, cfg);
    }

    /// @notice Permissionless Keeper rebalancing of ShortManager's independent Aave V4 USDC compartment.
    function rebalanceAave() external nonReentrant {
        address spoke = registry.aaveSpoke();
        if (spoke == address(0)) return;

        BrokexTypes.AaveCompartmentConfig memory cfg = registry.getShortAaveConfig();
        if (!registry.globalAaveEnabled() || !cfg.enabled) {
            _withdrawFromAave(type(uint256).max);
            return;
        }

        (uint256 utilBps,) = AaveV4Helper.hubStatus(registry.aaveHub(), registry.aaveUsdcAssetId());
        if (utilBps >= cfg.criticalUtilWithdrawBps) {
            _withdrawFromAave(type(uint256).max);
            return;
        }

        uint256 localBal = usdc.balanceOf(address(this));
        uint256 supplied = aaveSuppliedAssets();
        uint256 totalUsdc = localBal + supplied;
        uint256 targetLocal = Math.mulDiv(totalUsdc, cfg.localReserveBps, BrokexTypes.BPS);

        if (localBal < targetLocal) {
            _withdrawFromAave(targetLocal - localBal);
        } else if (localBal > targetLocal && utilBps < cfg.maxUtilStopDepositBps) {
            uint256 surplus = localBal - targetLocal;
            if (surplus >= cfg.minDepositUsdc) {
                uint256 actual = AaveV4Helper.supply(address(usdc), spoke, registry.aaveUsdcReserveId(), surplus);
                if (actual > 0) emit AaveDeposited(actual);
            }
        }
    }

    /// @notice Permissionless recovery of remaining ShortManager USDC from Aave V4 when Aave is disabled.
    function withdrawFromAaveOnDisable() external nonReentrant returns (uint256 withdrawn) {
        BrokexTypes.AaveCompartmentConfig memory cfg = registry.getShortAaveConfig();
        if (registry.globalAaveEnabled() && cfg.enabled) revert BrokexTypes.Unauthorized();
        return _withdrawFromAave(type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // Owner / Operator: Unconditional Forced Close & Ring-Fenced Revenue Claim
    // -------------------------------------------------------------------------

    /// @notice Allows Owner or authorized Operator to force-close a short (full or partial) at any time.
    ///         Executes at real Aerodrome market price, applies standard fees/interest, returns surplus to trader.
    function forceCloseShort(
        address asset,
        address trader,
        uint128 sharesToClose,
        uint128 maxUsdcIn,
        uint48 deadline
    ) external onlyOwnerOrOperator nonReentrant {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        uint128 qty = sharesToClose == 0 ? pos.sharesOwed : sharesToClose;
        _closeShortInternal(trader, asset, qty, maxUsdcIn, deadline, false, false, true, false, 0);
    }

    /// @notice Owner-only claim of realized BROKEX revenue (short fees, short interest, and real Aave yield).
    ///         Mathematically impossible to withdraw any wei of trader short collateral principal.
    function claimRevenue() external onlyOwner nonReentrant {
        uint256 claimable = claimableBrokexRevenue();
        if (claimable == 0) revert BrokexTypes.NothingToClaim();

        uint256 localBal = usdc.balanceOf(address(this));
        if (localBal < claimable) {
            _withdrawFromAave(claimable - localBal);
            localBal = usdc.balanceOf(address(this));
        }

        uint256 payout = Math.min(claimable, localBal);
        if (payout == 0) revert BrokexTypes.NothingToClaim();

        // Strict principal protection invariant check
        uint256 remainingAssets = (localBal - payout) + aaveSuppliedAssets();
        if (remainingAssets < totalShortCollateralUsdc) revert BrokexTypes.InsufficientVaultLiquidity();

        address treasuryAddr = registry.treasury();
        usdc.safeTransfer(treasuryAddr, payout);
        emit RevenueClaimed(treasuryAddr, payout);
    }

    // -------------------------------------------------------------------------
    // Aerodrome CL Direct Swap Callback (Exact Output Open & Close)
    // -------------------------------------------------------------------------

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external override {
        SwapContext storage ctx = _swapCtx;
        if (msg.sender != ctx.pool || ctx.pool == address(0)) revert BrokexTypes.InvalidCallback();

        if (ctx.isOpen) {
            // Exact Output USDC: pool expects Stock payment
            uint256 stockRequired = amount0Delta > 0 ? uint256(amount0Delta) : uint256(amount1Delta);
            if (stockRequired == 0 || stockRequired > ctx.slippageBound || stockRequired > type(uint128).max) {
                revert BrokexTypes.SlippageExceeded();
            }
            ctx.actualStockAmount = stockRequired;

            // Borrow exact required shares from LongManager (enforces physical availability + short cap)
            ILongManager(registry.longManager()).borrowSharesForShort(ctx.asset, uint128(stockRequired));
            IERC20(ctx.asset).safeTransfer(msg.sender, stockRequired);
        } else {
            // Exact Output Stock: pool expects USDC payment
            uint256 usdcCost = amount0Delta > 0 ? uint256(amount0Delta) : uint256(amount1Delta);
            if (usdcCost > ctx.slippageBound) revert BrokexTypes.SlippageExceeded();
            ctx.actualUsdcCost = usdcCost;

            uint256 collateralUsable = Math.min(ctx.positionCollateralAvailable, usdcCost);
            uint256 deficit = usdcCost > collateralUsable ? usdcCost - collateralUsable : 0;

            if (deficit > 0) {
                if (!ctx.allowBackstop) revert BrokexTypes.BackstopInsufficient();
                // Request verified LP backstop exclusively through LongManager (never directly from Vault)
                uint256 covered = ILongManager(registry.longManager()).requestShortBackstop(
                    ctx.asset, ctx.trader, ctx.sharesToClose, deficit
                );
                if (covered < deficit) revert BrokexTypes.BackstopInsufficient();
                ctx.backstopUsed = covered;
            }

            // Pull from ShortManager's Aave V4 compartment if local USDC is insufficient
            uint256 localBal = usdc.balanceOf(address(this));
            if (localBal < usdcCost) {
                _withdrawFromAave(usdcCost - localBal);
                if (usdc.balanceOf(address(this)) < usdcCost) revert BrokexTypes.InsufficientVaultLiquidity();
            }

            usdc.safeTransfer(msg.sender, usdcCost);
        }
    }

    // -------------------------------------------------------------------------
    // Public Views (Health, Provisions, Revenue, Aave)
    // -------------------------------------------------------------------------

    function getPosition(address trader, address asset) external view returns (BrokexTypes.ShortPosition memory) {
        BrokexTypes.ShortPosition memory pos = _positions[trader][asset];
        pos.accruedInterestUsdc += uint128(_pendingInterest(pos));
        return pos;
    }

    function aaveSuppliedAssets() public view returns (uint256) {
        return AaveV4Helper.suppliedAssets(registry.aaveSpoke(), registry.aaveUsdcReserveId(), address(this));
    }

    function claimableBrokexRevenue() public view returns (uint256) {
        uint256 totalAssets = usdc.balanceOf(address(this)) + aaveSuppliedAssets();
        return totalAssets > totalShortCollateralUsdc ? totalAssets - totalShortCollateralUsdc : 0;
    }

    /// @notice Bounded O(N_assets) short credit provision for Vault NAV backstop prudence.
    function totalShortProvisionUsdc() external view returns (uint256 totalProv) {
        address[] memory assets = registry.getActiveAssets();
        for (uint256 i = 0; i < assets.length; ++i) {
            address a = assets[i];
            uint256 indivProv = assetShortProvisionUsdc[a];
            uint256 assetShares = totalAssetShortShares[a];
            if (assetShares == 0) {
                totalProv += indivProv;
                continue;
            }

            BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(a);
            (bool ok, uint256 price18) = registry.tryGetRiskPrice18(a);
            uint256 aggProv = 0;
            if (ok && price18 > 0) {
                uint256 buyback = AerodromeLib.sharesToUsdcCeil(assetShares, price18, cfg.assetDecimals);
                uint256 stressed =
                    Math.mulDiv(buyback, BrokexTypes.BPS + cfg.provisionHaircutBps, BrokexTypes.BPS, Math.Rounding.Ceil);
                uint256 assetCollat = totalAssetShortCollateral[a];
                if (stressed > assetCollat) aggProv = stressed - assetCollat;
            }
            totalProv += Math.max(indivProv, aggProv);
        }
    }

    function getShortHealth(address trader, address asset) public view returns (BrokexTypes.ShortHealth memory h) {
        BrokexTypes.ShortPosition memory pos = _positions[trader][asset];
        if (pos.sharesOwed == 0) {
            h.healthFactorWad = type(uint256).max;
            return h;
        }

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        h.price18 = registry.getRiskPrice18(asset);
        h.buybackValueUsdc = AerodromeLib.sharesToUsdcCeil(pos.sharesOwed, h.price18, cfg.assetDecimals);
        h.collateralUsdc = pos.collateralUsdc;
        h.accruedInterestUsdc = pos.accruedInterestUsdc + _pendingInterest(pos);

        uint256 totalObligation = h.buybackValueUsdc + h.accruedInterestUsdc;
        h.remainingEquityUsdc = h.collateralUsdc > totalObligation ? h.collateralUsdc - totalObligation : 0;
        h.marginRatioBps =
            h.buybackValueUsdc == 0 ? 0 : Math.mulDiv(h.remainingEquityUsdc, BrokexTypes.BPS, h.buybackValueUsdc);

        uint256 reqBacking = Math.mulDiv(
            h.buybackValueUsdc, BrokexTypes.BPS + cfg.shortLiqMarginBps, BrokexTypes.BPS, Math.Rounding.Ceil
        ) + h.accruedInterestUsdc;

        h.healthFactorWad =
            reqBacking == 0 ? type(uint256).max : Math.mulDiv(h.collateralUsdc, BrokexTypes.WAD, reqBacking);

        uint256 netCollat = h.collateralUsdc > h.accruedInterestUsdc ? h.collateralUsdc - h.accruedInterestUsdc : 0;
        h.liquidationPrice18 = Math.mulDiv(
            netCollat * BrokexTypes.BPS,
            AerodromeLib.priceScaleFactor(cfg.assetDecimals),
            uint256(pos.sharesOwed) * (BrokexTypes.BPS + cfg.shortLiqMarginBps)
        );
        h.liquidatable = h.healthFactorWad < BrokexTypes.WAD;
    }

    // -------------------------------------------------------------------------
    // Internal Close, Swap, Interest & Provision Logic
    // -------------------------------------------------------------------------

    struct ShortCloseParams {
        address trader;
        address asset;
        uint128 sharesToClose;
        uint128 maxUsdcIn;
        uint48 deadline;
        bool isLiquidation;
        bool isRecall;
        bool isForced;
        bool fromReservation;
        uint64 expectedEpoch;
    }

    function _closeShortInternal(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 maxUsdcIn,
        uint48 deadline,
        bool isLiquidation,
        bool isRecall,
        bool isForced,
        bool fromReservation,
        uint64 expectedEpoch
    ) internal returns (uint256 usdcCost, uint256 execPrice18, uint256 backstopUsed) {
        return _executeCloseShort(
            ShortCloseParams(
                trader,
                asset,
                sharesToClose,
                maxUsdcIn,
                deadline,
                isLiquidation,
                isRecall,
                isForced,
                fromReservation,
                expectedEpoch
            )
        );
    }

    function _executeCloseShort(ShortCloseParams memory p)
        internal
        returns (uint256 usdcCost, uint256 execPrice18, uint256 backstopUsed)
    {
        if (block.timestamp > p.deadline) revert BrokexTypes.DeadlineExpired();

        BrokexTypes.ShortPosition storage pos = _positions[p.trader][p.asset];
        if (p.sharesToClose == 0 || p.sharesToClose > pos.sharesOwed) revert BrokexTypes.InsufficientPosition();

        if (p.fromReservation) {
            if (pos.positionEpoch != p.expectedEpoch) revert BrokexTypes.OrderStaleEpoch();
            uint128 rel = p.sharesToClose > pos.reservedCloseShares ? pos.reservedCloseShares : p.sharesToClose;
            pos.reservedCloseShares -= rel;
        } else if (!p.isLiquidation && !p.isRecall && !p.isForced) {
            if (p.sharesToClose > pos.sharesOwed - pos.reservedCloseShares) {
                revert BrokexTypes.InsufficientPosition();
            }
        }

        _accruePosition(pos);

        bool isFull = p.sharesToClose == pos.sharesOwed;
        uint256 interestDue = isFull
            ? pos.accruedInterestUsdc
            : Math.mulDiv(pos.accruedInterestUsdc, p.sharesToClose, pos.sharesOwed, Math.Rounding.Ceil);
        uint256 notionalReduction =
            isFull ? pos.debtNotionalUsdc : Math.mulDiv(pos.debtNotionalUsdc, p.sharesToClose, pos.sharesOwed);
        uint256 collateralAllocated =
            isFull ? pos.collateralUsdc : Math.mulDiv(pos.collateralUsdc, p.sharesToClose, pos.sharesOwed);

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(p.asset);

        // Exact Output Stock buyback directly on Aerodrome CLPool
        (usdcCost, backstopUsed) = _swapExactOutputStockForShortClose(cfg, p, pos.collateralUsdc, isFull);

        // Physically return exact bought shares to LongManager BEFORE reducing debt
        {
            address lm = registry.longManager();
            IERC20(p.asset).safeTransfer(lm, p.sharesToClose);
            ILongManager(lm).returnSharesFromShort(p.asset, p.sharesToClose);
        }

        execPrice18 = AerodromeLib.calcExecPrice18(usdcCost, p.sharesToClose, cfg.assetDecimals);
        if (!p.isLiquidation && !p.isRecall && !p.isForced) {
            registry.verifySwapExecution(p.asset, execPrice18);
        }

        // Settlement waterfall
        _settleShortCloseAccounting(
            p,
            ShortSettleData(
                isFull, usdcCost, collateralAllocated, interestDue, notionalReduction, backstopUsed, execPrice18
            )
        );

        _syncShortProvision(p.trader, p.asset, cfg);
    }

    struct ShortSettleData {
        bool isFull;
        uint256 usdcCost;
        uint256 collateralAllocated;
        uint256 interestDue;
        uint256 notionalReduction;
        uint256 backstopUsed;
        uint256 execPrice18;
    }

    function _settleShortCloseAccounting(ShortCloseParams memory p, ShortSettleData memory d) internal {
        BrokexTypes.ShortPosition storage pos = _positions[p.trader][p.asset];
        uint256 collateralConsumed;
        uint256 interestPaid;
        uint256 closeFee;
        uint256 traderPayout;

        if (d.usdcCost >= d.collateralAllocated) {
            collateralConsumed = Math.min(uint256(pos.collateralUsdc), d.usdcCost);
        } else {
            uint256 rem = d.collateralAllocated - d.usdcCost;
            interestPaid = Math.min(rem, d.interestDue);
            uint256 remAfterInt = rem - interestPaid;
            uint16 closeFeeBps = registry.getFeeConfig().shortCloseFeeBps;
            closeFee = Math.min(remAfterInt, Math.mulDiv(d.usdcCost, closeFeeBps, BrokexTypes.BPS));
            traderPayout = remAfterInt - closeFee;
            collateralConsumed = d.collateralAllocated;
        }

        pos.sharesOwed -= p.sharesToClose;
        pos.collateralUsdc -= uint128(collateralConsumed);
        pos.debtNotionalUsdc -= uint128(d.notionalReduction);
        pos.accruedInterestUsdc = d.isFull ? 0 : pos.accruedInterestUsdc - uint128(interestPaid);

        totalShortCollateralUsdc -= collateralConsumed;
        totalAssetShortShares[p.asset] -= p.sharesToClose;
        totalAssetShortCollateral[p.asset] -= collateralConsumed;

        if (pos.sharesOwed == 0) {
            pos.reservedCloseShares = 0;
            pos.debtNotionalUsdc = 0;
            pos.accruedInterestUsdc = 0;
            pos.aprBps = 0;
            pos.positionEpoch++;
        } else if (pos.reservedCloseShares > pos.sharesOwed) {
            pos.reservedCloseShares = pos.sharesOwed;
        }

        if (traderPayout > 0) {
            uint256 localBal = usdc.balanceOf(address(this));
            if (localBal < traderPayout) {
                _withdrawFromAave(traderPayout - localBal);
                if (usdc.balanceOf(address(this)) < traderPayout) revert BrokexTypes.InsufficientVaultLiquidity();
            }
            usdc.safeTransfer(p.trader, traderPayout);
        }

        emit ShortClosed(
            p.trader,
            p.asset,
            p.sharesToClose,
            d.usdcCost,
            interestPaid,
            closeFee,
            traderPayout,
            d.backstopUsed,
            d.execPrice18
        );
    }

    function _swapExactOutputUsdcForShortOpen(
        BrokexTypes.AssetConfig memory cfg,
        address asset,
        address trader,
        uint256 targetNotionalUsdc,
        uint128 maxSharesIn
    ) internal returns (uint256 stockSold, uint256 usdcReceived) {
        bool zeroForOne = !cfg.usdcIsToken0; // Stock -> USDC
        uint160 sqrtPriceLimit = zeroForOne ? AerodromeLib.MIN_SQRT_RATIO + 1 : AerodromeLib.MAX_SQRT_RATIO - 1;

        _swapCtx = SwapContext({
            pool: cfg.pool,
            asset: asset,
            trader: trader,
            isOpen: true,
            allowBackstop: false,
            sharesToClose: 0,
            slippageBound: maxSharesIn,
            positionCollateralAvailable: 0,
            actualStockAmount: 0,
            actualUsdcCost: 0,
            backstopUsed: 0
        });

        (int256 amount0, int256 amount1) = IAerodromeCLPool(cfg.pool).swap(
            address(this), zeroForOne, -int256(targetNotionalUsdc), sqrtPriceLimit, ""
        );

        stockSold = _swapCtx.actualStockAmount;
        delete _swapCtx;

        // Fill or Kill Exact Output: verify exact targetNotionalUsdc received and exact stockSold consumed
        (int256 deltaIn, int256 deltaOut) = zeroForOne ? (amount0, amount1) : (amount1, amount0);
        if (deltaOut >= 0 || uint256(-deltaOut) != targetNotionalUsdc || deltaIn <= 0 || uint256(deltaIn) != stockSold) {
            revert BrokexTypes.SlippageExceeded();
        }
        usdcReceived = uint256(-deltaOut);
    }

    function _swapExactOutputStockForShortClose(
        BrokexTypes.AssetConfig memory cfg,
        ShortCloseParams memory p,
        uint256 posCollateralAvailable,
        bool isFull
    ) internal returns (uint256 usdcCost, uint256 backstopUsed) {
        bool zeroForOne = cfg.usdcIsToken0; // USDC -> Stock
        uint160 sqrtPriceLimit = zeroForOne ? AerodromeLib.MIN_SQRT_RATIO + 1 : AerodromeLib.MAX_SQRT_RATIO - 1;

        _swapCtx = SwapContext({
            pool: cfg.pool,
            asset: p.asset,
            trader: p.trader,
            isOpen: false,
            allowBackstop: p.isLiquidation || p.isRecall || p.isForced || isFull,
            sharesToClose: p.sharesToClose,
            slippageBound: p.maxUsdcIn,
            positionCollateralAvailable: posCollateralAvailable,
            actualStockAmount: 0,
            actualUsdcCost: 0,
            backstopUsed: 0
        });

        (int256 amount0, int256 amount1) = IAerodromeCLPool(cfg.pool).swap(
            address(this), zeroForOne, -int256(uint256(p.sharesToClose)), sqrtPriceLimit, ""
        );

        usdcCost = _swapCtx.actualUsdcCost;
        backstopUsed = _swapCtx.backstopUsed;
        delete _swapCtx;

        // Fill or Kill Exact Output: verify exact sharesToClose received and exact usdcCost consumed
        (int256 deltaIn, int256 deltaOut) = zeroForOne ? (amount0, amount1) : (amount1, amount0);
        if (
            deltaOut >= 0 || uint256(-deltaOut) != uint256(p.sharesToClose) || deltaIn <= 0
                || uint256(deltaIn) != usdcCost
        ) {
            revert BrokexTypes.SlippageExceeded();
        }
    }

    function _pendingInterest(BrokexTypes.ShortPosition memory pos) internal view returns (uint256) {
        if (pos.sharesOwed == 0 || pos.debtNotionalUsdc == 0 || block.timestamp <= pos.lastAccrualTime) return 0;
        uint256 dt = block.timestamp - pos.lastAccrualTime;
        return Math.mulDiv(
            uint256(pos.debtNotionalUsdc) * pos.aprBps, dt, BrokexTypes.BPS * BrokexTypes.SECONDS_PER_YEAR
        );
    }

    function _accruePosition(BrokexTypes.ShortPosition storage pos) internal {
        uint256 pending = _pendingInterest(pos);
        if (pending > 0) {
            pos.accruedInterestUsdc += uint128(pending);
        }
        if (pos.sharesOwed > 0) {
            pos.lastAccrualTime = uint48(block.timestamp);
        }
    }

    function _syncShortProvision(address trader, address asset, BrokexTypes.AssetConfig memory cfg) internal {
        BrokexTypes.ShortPosition storage pos = _positions[trader][asset];
        uint256 newProv = 0;

        if (pos.sharesOwed > 0) {
            (bool ok, uint256 price18) = registry.tryGetRiskPrice18(asset);
            if (ok && price18 > 0) {
                uint256 buyback = AerodromeLib.sharesToUsdcCeil(pos.sharesOwed, price18, cfg.assetDecimals);
                uint256 stressed =
                    Math.mulDiv(buyback, BrokexTypes.BPS + cfg.provisionHaircutBps, BrokexTypes.BPS, Math.Rounding.Ceil)
                        + pos.accruedInterestUsdc;
                if (stressed > pos.collateralUsdc) {
                    newProv = stressed - pos.collateralUsdc;
                }
            }
        }

        uint256 oldProv = pos.lastProvisionUsdc;
        if (newProv != oldProv) {
            totalIndividualShortProvisionUsdc = totalIndividualShortProvisionUsdc - oldProv + newProv;
            assetShortProvisionUsdc[asset] = assetShortProvisionUsdc[asset] - oldProv + newProv;
            pos.lastProvisionUsdc = uint128(newProv);
        }
    }

    function _withdrawFromAave(uint256 amount) internal returns (uint256 actual) {
        actual = AaveV4Helper.withdraw(
            address(usdc),
            registry.aaveSpoke(),
            registry.aaveHub(),
            registry.aaveUsdcReserveId(),
            registry.aaveUsdcAssetId(),
            amount
        );
        if (actual > 0) emit AaveWithdrawn(actual);
    }
}
