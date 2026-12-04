// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IBrokexRegistry} from "./interfaces/IBrokexRegistry.sol";
import {ILongManager} from "./interfaces/ILongManager.sol";
import {IShortManager} from "./interfaces/IShortManager.sol";
import {AerodromeLib} from "./libraries/AerodromeLib.sol";
import {BrokexTypes} from "./libraries/BrokexTypes.sol";

/// @title BrokexRouter
/// @notice Single user entry point for all trading actions and on-chain Limit / SL / TP orders.
///         Traders ONLY approve BrokexRouter for USDC; no Manager ever pulls USDC from a trader wallet.
contract BrokexRouter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    IBrokexRegistry public immutable registry;
    IERC20 public immutable usdc;

    uint256 public nextOrderId = 1;
    mapping(uint256 => BrokexTypes.Order) public orders;

    // --- Events ---
    event LimitOrderCreated(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        BrokexTypes.OrderType orderType,
        uint128 amount,
        uint16 leverageBps,
        uint128 triggerPrice18,
        uint48 expiry
    );
    event LimitOrderExecuted(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        BrokexTypes.OrderType orderType,
        uint256 execPrice18
    );
    event LimitOrderCancelled(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        BrokexTypes.OrderType orderType
    );
    event StopLossTriggered(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        uint256 triggerRiskPrice18,
        uint256 execPrice18
    );
    event TakeProfitTriggered(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        uint256 triggerRiskPrice18,
        uint256 execPrice18
    );
    event CloseOrderExecuted(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        BrokexTypes.OrderType orderType,
        uint128 requestedShares,
        uint128 closedShares,
        uint256 execPrice18
    );
    event CloseOrderCleaned(
        uint256 indexed orderId,
        address indexed trader,
        address indexed asset,
        BrokexTypes.OrderType orderType,
        uint128 requestedShares
    );

    constructor(address registry_) {
        if (registry_ == address(0)) revert BrokexTypes.ZeroAddress();
        registry = IBrokexRegistry(registry_);
        usdc = IERC20(registry.usdc());
    }

    // -------------------------------------------------------------------------
    // Market Operations (Long & Short)
    // -------------------------------------------------------------------------

    function openLong(
        address asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 minSharesOut,
        uint48 deadline
    ) external nonReentrant returns (uint128 sharesReceived) {
        if (marginUsdc == 0) revert BrokexTypes.ZeroAmount();
        address lm = registry.longManager();
        usdc.safeTransferFrom(msg.sender, lm, marginUsdc);
        (sharesReceived,) = ILongManager(lm).openLong(msg.sender, asset, marginUsdc, leverageBps, minSharesOut, deadline);
    }

    function closeLong(address asset, uint128 sharesToClose, uint128 minUsdcOut, uint48 deadline)
        external
        nonReentrant
        returns (uint256 usdcProceeds)
    {
        if (sharesToClose == 0) revert BrokexTypes.ZeroAmount();
        (usdcProceeds,) = ILongManager(registry.longManager()).closeLong(
            msg.sender, asset, sharesToClose, minUsdcOut, deadline, false, 0
        );
    }

    /// @notice Creates an irrevocable PendingLongClose when free shares are insufficient due to short borrowing.
    function requestLongClose(address asset, uint128 sharesToClose, uint128 minUsdcOut, uint48 deadline)
        external
        nonReentrant
    {
        if (sharesToClose == 0) revert BrokexTypes.ZeroAmount();
        ILongManager(registry.longManager()).requestPendingClose(msg.sender, asset, sharesToClose, minUsdcOut, deadline);
    }

    function addLongMargin(address asset, uint128 amountUsdc) external nonReentrant returns (uint256 debtRepaid) {
        if (amountUsdc == 0) revert BrokexTypes.ZeroAmount();
        address lm = registry.longManager();
        usdc.safeTransferFrom(msg.sender, lm, amountUsdc);
        debtRepaid = ILongManager(lm).addMargin(msg.sender, asset, amountUsdc);
    }

    function openShort(
        address asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 maxSharesIn,
        uint48 deadline
    ) external nonReentrant returns (uint128 sharesBorrowed) {
        if (marginUsdc == 0) revert BrokexTypes.ZeroAmount();
        address sm = registry.shortManager();
        usdc.safeTransferFrom(msg.sender, sm, marginUsdc);
        (sharesBorrowed,) =
            IShortManager(sm).openShort(msg.sender, asset, marginUsdc, leverageBps, maxSharesIn, deadline);
    }

    function closeShort(address asset, uint128 sharesToClose, uint128 maxUsdcIn, uint48 deadline)
        external
        nonReentrant
        returns (uint256 usdcCost)
    {
        if (sharesToClose == 0) revert BrokexTypes.ZeroAmount();
        (usdcCost,) = IShortManager(registry.shortManager()).closeShort(
            msg.sender, asset, sharesToClose, maxUsdcIn, deadline, false, 0
        );
    }

    function addShortMargin(address asset, uint128 amountUsdc) external nonReentrant {
        if (amountUsdc == 0) revert BrokexTypes.ZeroAmount();
        address sm = registry.shortManager();
        usdc.safeTransferFrom(msg.sender, sm, amountUsdc);
        IShortManager(sm).addMargin(msg.sender, asset, amountUsdc);
    }

    // -------------------------------------------------------------------------
    // On-Chain Orders: Limit Open, Limit Close, Stop Loss, Take Profit
    // -------------------------------------------------------------------------

    function createLimitOpenOrder(
        address asset,
        bool isLong,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 limitPrice18,
        uint48 expiry
    ) external nonReentrant returns (uint256 orderId) {
        if (marginUsdc == 0 || limitPrice18 == 0) revert BrokexTypes.ZeroAmount();
        if (expiry != 0 && expiry <= block.timestamp) revert BrokexTypes.DeadlineExpired();

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        if (!cfg.active || registry.opensPaused()) revert BrokexTypes.AssetNotActive();
        if (!isLong && !cfg.shortEnabled) revert BrokexTypes.ShortNotEnabled();

        uint16 maxLev = isLong ? cfg.maxLongLeverageBps : cfg.maxShortLeverageBps;
        if (leverageBps < cfg.minLeverageBps || leverageBps > maxLev) revert BrokexTypes.InvalidLeverage();

        // Escrow exact gross margin in Router (opening fee will be deducted from margin at execution)
        usdc.safeTransferFrom(msg.sender, address(this), marginUsdc);

        BrokexTypes.OrderType oType =
            isLong ? BrokexTypes.OrderType.LIMIT_OPEN_LONG : BrokexTypes.OrderType.LIMIT_OPEN_SHORT;

        orderId = nextOrderId++;
        orders[orderId] = BrokexTypes.Order({
            trader: msg.sender,
            asset: asset,
            orderType: oType,
            leverageBps: leverageBps,
            maxSlippageBps: 0,
            expiry: expiry,
            positionEpoch: 0,
            amount: marginUsdc,
            triggerPrice18: limitPrice18,
            active: true
        });

        emit LimitOrderCreated(orderId, msg.sender, asset, oType, marginUsdc, leverageBps, limitPrice18, expiry);
    }

    function createCloseOrder(
        address asset,
        BrokexTypes.OrderType orderType,
        uint128 shares,
        uint128 triggerPrice18,
        uint16 maxSlippageBps,
        uint48 expiry
    ) external nonReentrant returns (uint256 orderId) {
        if (shares == 0 || triggerPrice18 == 0) revert BrokexTypes.ZeroAmount();
        if (expiry != 0 && expiry <= block.timestamp) revert BrokexTypes.DeadlineExpired();
        if (
            orderType == BrokexTypes.OrderType.LIMIT_OPEN_LONG
                || orderType == BrokexTypes.OrderType.LIMIT_OPEN_SHORT
        ) {
            revert BrokexTypes.InvalidParameter();
        }
        bool isSlTp = _isSlTp(orderType);
        if (isSlTp && (maxSlippageBps == 0 || maxSlippageBps > 5000)) {
            revert BrokexTypes.InvalidParameter();
        }

        uint64 epoch;
        if (_isLongOrder(orderType)) {
            epoch = ILongManager(registry.longManager()).reserveShares(msg.sender, asset, shares);
        } else {
            epoch = IShortManager(registry.shortManager()).reserveShares(msg.sender, asset, shares);
        }

        orderId = nextOrderId++;
        orders[orderId] = BrokexTypes.Order({
            trader: msg.sender,
            asset: asset,
            orderType: orderType,
            leverageBps: 0,
            maxSlippageBps: maxSlippageBps,
            expiry: expiry,
            positionEpoch: epoch,
            amount: shares,
            triggerPrice18: triggerPrice18,
            active: true
        });

        emit LimitOrderCreated(orderId, msg.sender, asset, orderType, shares, 0, triggerPrice18, expiry);
    }

    /// @notice Cancels an active order. Callable by the trader anytime, or by any Keeper if expired or stale epoch.
    function cancelOrder(uint256 orderId) external nonReentrant {
        BrokexTypes.Order storage order = orders[orderId];
        if (!order.active) revert BrokexTypes.OrderNotActive();

        if (msg.sender != order.trader) {
            bool isExpired = order.expiry != 0 && block.timestamp > order.expiry;
            if (!isExpired && !_isStaleCloseOrder(order)) {
                revert BrokexTypes.Unauthorized();
            }
        }

        order.active = false;

        if (_isOpenOrder(order.orderType)) {
            usdc.safeTransfer(order.trader, order.amount);
        } else if (_isLongOrder(order.orderType)) {
            ILongManager(registry.longManager()).releaseShares(
                order.trader, order.asset, order.amount, order.positionEpoch
            );
        } else {
            IShortManager(registry.shortManager()).releaseShares(
                order.trader, order.asset, order.amount, order.positionEpoch
            );
        }

        emit LimitOrderCancelled(orderId, order.trader, order.asset, order.orderType);
    }

    /// @notice Permissionless Keeper execution of Limit Open, Limit Close, Stop Loss, and Take Profit orders.
    function executeOrder(uint256 orderId, uint128 slippageBound, uint48 deadline) external nonReentrant {
        if (block.timestamp > deadline) revert BrokexTypes.DeadlineExpired();

        BrokexTypes.Order storage order = orders[orderId];
        if (!order.active) revert BrokexTypes.OrderNotActive();
        if (order.expiry != 0 && block.timestamp > order.expiry) revert BrokexTypes.OrderExpired();

        BrokexTypes.Order memory ord = order;
        order.active = false;

        if (ord.orderType == BrokexTypes.OrderType.LIMIT_OPEN_LONG) {
            address lm = registry.longManager();
            usdc.safeTransfer(lm, ord.amount);
            (, uint256 execPrice18) =
                ILongManager(lm).openLong(ord.trader, ord.asset, ord.amount, ord.leverageBps, slippageBound, deadline);
            if (execPrice18 > ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();
            emit LimitOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, execPrice18);
            return;
        }

        if (ord.orderType == BrokexTypes.OrderType.LIMIT_OPEN_SHORT) {
            address sm = registry.shortManager();
            usdc.safeTransfer(sm, ord.amount);
            (, uint256 execPrice18) =
                IShortManager(sm).openShort(ord.trader, ord.asset, ord.amount, ord.leverageBps, slippageBound, deadline);
            if (execPrice18 < ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();
            emit LimitOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, execPrice18);
            return;
        }

        // All 6 close order types treat order.amount as a MAXIMUM quantity to close:
        // actualSharesToClose = min(order.amount, currentPositionShares).
        bool isLongClose = _isLongOrder(ord.orderType);
        (uint128 currentShares, uint64 currentEpoch) = _getClosePositionState(isLongClose, ord.trader, ord.asset);

        // Cleanly deactivate empty or stale-epoch orders BEFORE oracle or SL/TP trigger checks (no revert)
        if (currentShares == 0 || currentEpoch != ord.positionEpoch) {
            if (isLongClose) {
                ILongManager(registry.longManager()).releaseShares(
                    ord.trader, ord.asset, ord.amount, ord.positionEpoch
                );
            } else {
                IShortManager(registry.shortManager()).releaseShares(
                    ord.trader, ord.asset, ord.amount, ord.positionEpoch
                );
            }
            emit LimitOrderCancelled(orderId, ord.trader, ord.asset, ord.orderType);
            emit CloseOrderCleaned(orderId, ord.trader, ord.asset, ord.orderType, ord.amount);
            return;
        }

        uint128 actualShares = ord.amount <= currentShares ? ord.amount : currentShares;

        if (ord.orderType == BrokexTypes.OrderType.LIMIT_CLOSE_LONG) {
            uint128 effectiveMinOut = _scaleLimitBoundFloor(slippageBound, actualShares, ord.amount);
            (, uint256 execPrice18) = ILongManager(registry.longManager()).closeLong(
                ord.trader, ord.asset, actualShares, effectiveMinOut, deadline, true, ord.positionEpoch
            );
            if (execPrice18 < ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();
            emit LimitOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, execPrice18);
            emit CloseOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, ord.amount, actualShares, execPrice18);
            return;
        }

        if (ord.orderType == BrokexTypes.OrderType.LIMIT_CLOSE_SHORT) {
            uint128 effectiveMaxIn = _scaleLimitBoundCeil(slippageBound, actualShares, ord.amount);
            (, uint256 execPrice18) = IShortManager(registry.shortManager()).closeShort(
                ord.trader, ord.asset, actualShares, effectiveMaxIn, deadline, true, ord.positionEpoch
            );
            if (execPrice18 > ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();
            emit LimitOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, execPrice18);
            emit CloseOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, ord.amount, actualShares, execPrice18);
            return;
        }

        // SL / TP execution governed by configured risk price (TWAP / Chainlink / Spot per asset oracle mode)
        _executeSlTpOrder(orderId, ord, actualShares, slippageBound, deadline);
    }

    function _executeSlTpOrder(
        uint256 orderId,
        BrokexTypes.Order memory ord,
        uint128 actualShares,
        uint128 slippageBound,
        uint48 deadline
    ) internal {
        uint256 riskPrice18 = registry.getRiskPrice18(ord.asset);

        if (_isLongOrder(ord.orderType)) {
            bool isSl = ord.orderType == BrokexTypes.OrderType.STOP_LOSS_LONG;
            if (isSl && riskPrice18 > ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();
            if (!isSl && riskPrice18 < ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();

            uint128 minOut = _calcSlTpLongMinOut(ord, actualShares, riskPrice18, slippageBound);
            (, uint256 execPrice18) = ILongManager(registry.longManager()).closeLong(
                ord.trader, ord.asset, actualShares, minOut, deadline, true, ord.positionEpoch
            );
            if (isSl) {
                emit StopLossTriggered(orderId, ord.trader, ord.asset, riskPrice18, execPrice18);
            } else {
                emit TakeProfitTriggered(orderId, ord.trader, ord.asset, riskPrice18, execPrice18);
            }
            emit CloseOrderExecuted(orderId, ord.trader, ord.asset, ord.orderType, ord.amount, actualShares, execPrice18);
            return;
        }

        // STOP_LOSS_SHORT or TAKE_PROFIT_SHORT
        bool isShortSl = ord.orderType == BrokexTypes.OrderType.STOP_LOSS_SHORT;
        if (isShortSl && riskPrice18 < ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();
        if (!isShortSl && riskPrice18 > ord.triggerPrice18) revert BrokexTypes.OrderConditionNotMet();

        uint128 maxIn = _calcSlTpShortMaxIn(ord, actualShares, riskPrice18, slippageBound);
        (, uint256 shortExecPrice18) = IShortManager(registry.shortManager()).closeShort(
            ord.trader, ord.asset, actualShares, maxIn, deadline, true, ord.positionEpoch
        );
        if (isShortSl) {
            emit StopLossTriggered(orderId, ord.trader, ord.asset, riskPrice18, shortExecPrice18);
        } else {
            emit TakeProfitTriggered(orderId, ord.trader, ord.asset, riskPrice18, shortExecPrice18);
        }
        emit CloseOrderExecuted(
            orderId, ord.trader, ord.asset, ord.orderType, ord.amount, actualShares, shortExecPrice18
        );
    }

    function _calcSlTpLongMinOut(
        BrokexTypes.Order memory ord,
        uint128 actualShares,
        uint256 riskPrice18,
        uint128 slippageBound
    ) internal view returns (uint128) {
        uint8 assetDec = registry.getAssetConfig(ord.asset).assetDecimals;
        uint256 expectedUsdc = AerodromeLib.sharesToUsdc(actualShares, riskPrice18, assetDec);
        uint256 computedMin = Math.mulDiv(expectedUsdc, BrokexTypes.BPS - ord.maxSlippageBps, BrokexTypes.BPS);
        uint256 scaledBound = _scaleLimitBoundFloor(slippageBound, actualShares, ord.amount);
        return uint128(scaledBound > computedMin ? scaledBound : computedMin);
    }

    function _calcSlTpShortMaxIn(
        BrokexTypes.Order memory ord,
        uint128 actualShares,
        uint256 riskPrice18,
        uint128 slippageBound
    ) internal view returns (uint128) {
        uint8 assetDec = registry.getAssetConfig(ord.asset).assetDecimals;
        uint256 expectedBuyback = AerodromeLib.sharesToUsdcCeil(actualShares, riskPrice18, assetDec);
        uint256 computedMax =
            Math.mulDiv(expectedBuyback, BrokexTypes.BPS + ord.maxSlippageBps, BrokexTypes.BPS, Math.Rounding.Ceil);
        if (slippageBound > 0) {
            uint256 scaledBound = _scaleLimitBoundCeil(slippageBound, actualShares, ord.amount);
            if (scaledBound < computedMax) computedMax = scaledBound;
        }
        return uint128(computedMax);
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _getClosePositionState(bool isLong, address trader, address asset)
        internal
        view
        returns (uint128 shares, uint64 epoch)
    {
        if (isLong) {
            BrokexTypes.LongPosition memory p = ILongManager(registry.longManager()).getPosition(trader, asset);
            return (p.shares, p.positionEpoch);
        }
        BrokexTypes.ShortPosition memory sp = IShortManager(registry.shortManager()).getPosition(trader, asset);
        return (sp.sharesOwed, sp.positionEpoch);
    }

    function _scaleLimitBoundFloor(uint128 bound, uint128 actualShares, uint128 requestedShares)
        internal
        pure
        returns (uint128)
    {
        if (bound == 0 || actualShares >= requestedShares) return bound;
        return uint128(Math.mulDiv(bound, actualShares, requestedShares, Math.Rounding.Floor));
    }

    function _scaleLimitBoundCeil(uint128 bound, uint128 actualShares, uint128 requestedShares)
        internal
        pure
        returns (uint128)
    {
        if (bound == 0 || actualShares >= requestedShares) return bound;
        return uint128(Math.mulDiv(bound, actualShares, requestedShares, Math.Rounding.Ceil));
    }

    function _isOpenOrder(BrokexTypes.OrderType t) internal pure returns (bool) {
        return t == BrokexTypes.OrderType.LIMIT_OPEN_LONG || t == BrokexTypes.OrderType.LIMIT_OPEN_SHORT;
    }

    function _isLongOrder(BrokexTypes.OrderType t) internal pure returns (bool) {
        return t == BrokexTypes.OrderType.LIMIT_OPEN_LONG || t == BrokexTypes.OrderType.LIMIT_CLOSE_LONG
            || t == BrokexTypes.OrderType.STOP_LOSS_LONG || t == BrokexTypes.OrderType.TAKE_PROFIT_LONG;
    }

    function _isSlTp(BrokexTypes.OrderType t) internal pure returns (bool) {
        return t == BrokexTypes.OrderType.STOP_LOSS_LONG || t == BrokexTypes.OrderType.TAKE_PROFIT_LONG
            || t == BrokexTypes.OrderType.STOP_LOSS_SHORT || t == BrokexTypes.OrderType.TAKE_PROFIT_SHORT;
    }

    function _isStaleCloseOrder(BrokexTypes.Order storage order) internal view returns (bool) {
        if (_isOpenOrder(order.orderType)) return false;
        if (_isLongOrder(order.orderType)) {
            BrokexTypes.LongPosition memory p = ILongManager(registry.longManager()).getPosition(order.trader, order.asset);
            return p.shares == 0 || p.positionEpoch != order.positionEpoch;
        } else {
            BrokexTypes.ShortPosition memory p =
                IShortManager(registry.shortManager()).getPosition(order.trader, order.asset);
            return p.sharesOwed == 0 || p.positionEpoch != order.positionEpoch;
        }
    }
}
