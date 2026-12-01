// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IAerodromeCLPool, IUniswapV3SwapCallback} from "./interfaces/IAerodromeCLPool.sol";
import {IBrokexRegistry} from "./interfaces/IBrokexRegistry.sol";
import {IBrokexVault} from "./interfaces/IBrokexVault.sol";
import {IShortManager} from "./interfaces/IShortManager.sol";
import {AerodromeLib} from "./libraries/AerodromeLib.sol";
import {BrokexTypes} from "./libraries/BrokexTypes.sol";

/// @title LongManager
/// @notice Manages cumulative long positions, physical tokenized stock custody, global long debt index,
///         share lending to ShortManager, short recalls, bounded credit provisioning, liquidations,
///         owner/operator forced closures, and verified short backstop relaying to BrokexVault.
///         Stock Aave deposits are intentionally omitted / disabled in V1.
contract LongManager is IUniswapV3SwapCallback, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IBrokexRegistry public immutable registry;
    IERC20 public immutable usdc;

    // Global long debt index (RAY = 1e27), monotonically increasing
    uint256 public longDebtIndex = BrokexTypes.RAY;
    uint48 public lastIndexUpdate;
    uint256 public totalLongDebtShares;

    // Provisioning aggregates (O(1) per position update, O(N_assets) bounded in Vault NAV)
    uint256 public totalLongProvisionUsdc;
    mapping(address => uint256) public totalLongShares;
    mapping(address => uint256) public totalBorrowedShares;
    mapping(address => uint256) public totalAssetLongDebtShares;
    mapping(address => uint256) public assetLongProvisionUsdc;
    mapping(address => uint256) public pendingRecallShares;

    // BROKEX accrued fee revenue from long opens & closes (strictly isolated from LP funds)
    uint256 public brokexAccruedRevenue;

    // Per-(trader, asset) storage
    mapping(address => mapping(address => BrokexTypes.LongPosition)) private _positions;
    mapping(address => mapping(address => BrokexTypes.PendingLongClose)) public pendingCloses;

    // Strict Aerodrome CL swap callback guard
    address private _activeSwapPool;

    // --- Events ---
    event LongOpened(
        address indexed trader,
        address indexed asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint256 borrowedUsdc,
        uint128 sharesReceived,
        uint256 openFeeUsdc,
        uint256 execPrice18
    );
    event LongIncreased(
        address indexed trader,
        address indexed asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint256 borrowedUsdc,
        uint128 sharesReceived,
        uint256 openFeeUsdc,
        uint256 execPrice18
    );
    event LongClosed(
        address indexed trader,
        address indexed asset,
        uint128 sharesClosed,
        uint256 usdcProceeds,
        uint256 debtRepaid,
        uint256 badDebt,
        uint256 closeFeeUsdc,
        uint256 traderPayout,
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
    event SharesBorrowed(address indexed asset, uint128 shares, uint256 totalBorrowed);
    event SharesReturned(address indexed asset, uint128 shares, uint256 totalBorrowed);
    event ShortRecalled(
        address indexed asset, address indexed shortTrader, address indexed keeper, uint128 sharesRecalled
    );
    event PendingLongCloseCreated(
        address indexed trader, address indexed asset, uint128 shares, uint128 minUsdcOut, uint48 deadline
    );
    event PendingLongCloseAdjusted(
        address indexed trader, address indexed asset, uint128 oldShares, uint128 newShares, uint128 newMinUsdcOut
    );
    event PendingLongCloseExpired(address indexed trader, address indexed asset, uint128 shares);
    event RevenueClaimed(address indexed treasury, uint256 amount);

    modifier onlyRouter() {
        _checkRouter();
        _;
    }

    modifier onlyShortManager() {
        _checkShortManager();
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

    function _checkShortManager() internal view {
        if (msg.sender != registry.shortManager()) revert BrokexTypes.Unauthorized();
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
        lastIndexUpdate = uint48(block.timestamp);
    }

    // -------------------------------------------------------------------------
    // Global Long Interest Accrual (Permissionless)
    // -------------------------------------------------------------------------

    function accrueLongInterest() public returns (uint256 newIndex) {
        newIndex = previewLongDebtIndex();
        if (block.timestamp > lastIndexUpdate) {
            longDebtIndex = newIndex;
            lastIndexUpdate = uint48(block.timestamp);
        }
    }

    function previewLongDebtIndex() public view returns (uint256) {
        uint256 current = longDebtIndex;
        if (block.timestamp <= lastIndexUpdate || totalLongDebtShares == 0) {
            return current;
        }
        uint256 dt = block.timestamp - lastIndexUpdate;
        uint256 aprBps = currentLongAprBps();
        uint256 delta = Math.mulDiv(current, aprBps * dt, BrokexTypes.BPS * BrokexTypes.SECONDS_PER_YEAR);
        return current + delta;
    }

    function currentLongAprBps() public view returns (uint256) {
        BrokexTypes.LongRateConfig memory rc = registry.getLongRateConfig();
        address vaultAddr = registry.vault();
        if (vaultAddr == address(0) || totalLongDebtShares == 0) return rc.minAprBps;

        uint256 debtNow = Math.mulDiv(totalLongDebtShares, longDebtIndex, BrokexTypes.RAY);
        uint256 grossAssets = IBrokexVault(vaultAddr).vaultGrossAssetsWithoutLongDebt() + debtNow;
        if (grossAssets == 0) return rc.maxAprBps;

        uint256 utilBps = Math.min(BrokexTypes.BPS, Math.mulDiv(debtNow, BrokexTypes.BPS, grossAssets));
        if (utilBps <= rc.optimalUtilizationBps) {
            return rc.minAprBps + Math.mulDiv(rc.optimalAprBps - rc.minAprBps, utilBps, rc.optimalUtilizationBps);
        }
        uint256 excess = utilBps - rc.optimalUtilizationBps;
        uint256 slopeDenom = BrokexTypes.BPS - rc.optimalUtilizationBps;
        return rc.optimalAprBps + Math.mulDiv(rc.maxAprBps - rc.optimalAprBps, excess, slopeDenom);
    }

    // -------------------------------------------------------------------------
    // Router Entrypoints: Open, Close, Pending Close, Margin, Reservations
    // -------------------------------------------------------------------------

    struct OpenLongResult {
        uint256 idx;
        uint256 borrowedUsdc;
        uint256 openFee;
        uint256 usdcToSwap;
    }

    function openLong(
        address trader,
        address asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 minSharesOut,
        uint48 deadline
    ) external onlyRouter nonReentrant returns (uint128 sharesReceived, uint256 execPrice18) {
        if (block.timestamp > deadline) revert BrokexTypes.DeadlineExpired();
        if (registry.opensPaused()) revert BrokexTypes.OpensPaused();

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        if (!cfg.active) revert BrokexTypes.AssetNotActive();
        if (leverageBps < cfg.minLeverageBps || leverageBps > cfg.maxLongLeverageBps) {
            revert BrokexTypes.InvalidLeverage();
        }

        OpenLongResult memory r = _prepareLongOpen(marginUsdc, leverageBps);

        uint256 received = _swapExactInput(cfg.pool, address(usdc), cfg.usdcIsToken0, r.usdcToSwap);
        if (received == 0 || received < minSharesOut || received > type(uint128).max) {
            revert BrokexTypes.SlippageExceeded();
        }
        sharesReceived = uint128(received);
        execPrice18 = AerodromeLib.calcExecPrice18(r.usdcToSwap, received, cfg.assetDecimals);
        registry.verifySwapExecution(asset, execPrice18);

        bool isIncrease = _recordLongOpen(trader, asset, cfg, sharesReceived, r.borrowedUsdc, r.idx, execPrice18);
        _syncPositionProvision(trader, asset, cfg, r.idx);

        if (isIncrease) {
            emit LongIncreased(
                trader, asset, marginUsdc, leverageBps, r.borrowedUsdc, sharesReceived, r.openFee, execPrice18
            );
        } else {
            emit LongOpened(
                trader, asset, marginUsdc, leverageBps, r.borrowedUsdc, sharesReceived, r.openFee, execPrice18
            );
        }
    }

    function _prepareLongOpen(uint128 marginUsdc, uint16 leverageBps) internal returns (OpenLongResult memory r) {
        r.idx = accrueLongInterest();
        r.borrowedUsdc = Math.mulDiv(marginUsdc, uint256(leverageBps) - BrokexTypes.BPS, BrokexTypes.BPS);
        uint256 grossNotional = uint256(marginUsdc) + r.borrowedUsdc;

        BrokexTypes.FeeConfig memory fc = registry.getFeeConfig();
        r.openFee = Math.mulDiv(grossNotional, fc.longOpenFeeBps, BrokexTypes.BPS);
        if (marginUsdc <= r.openFee) revert BrokexTypes.MarginTooSmallForFee();

        r.usdcToSwap = grossNotional - r.openFee;
        uint256 brokexFee = Math.mulDiv(r.openFee, fc.longOpenBrokexShareBps, BrokexTypes.BPS);
        uint256 lpFee = r.openFee - brokexFee;
        brokexAccruedRevenue += brokexFee;

        address vaultAddr = registry.vault();
        if (lpFee > 0) {
            usdc.safeTransfer(vaultAddr, lpFee);
            IBrokexVault(vaultAddr).depositLpFee(lpFee);
        }
        if (r.borrowedUsdc > 0) {
            IBrokexVault(vaultAddr).borrowForLong(r.borrowedUsdc);
        }
    }

    function _recordLongOpen(
        address trader,
        address asset,
        BrokexTypes.AssetConfig memory cfg,
        uint128 sharesReceived,
        uint256 borrowedUsdc,
        uint256 idx,
        uint256 execPrice18
    ) internal returns (bool isIncrease) {
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        isIncrease = pos.shares > 0;
        if (!isIncrease) {
            pos.positionEpoch++;
        }

        uint256 newDebtShares =
            borrowedUsdc == 0 ? 0 : Math.mulDiv(borrowedUsdc, BrokexTypes.RAY, idx, Math.Rounding.Ceil);

        pos.shares += sharesReceived;
        pos.debtShares += uint128(newDebtShares);
        totalLongDebtShares += newDebtShares;
        totalAssetLongDebtShares[asset] += newDebtShares;
        totalLongShares[asset] += sharesReceived;

        if (pos.debtShares > 0) {
            uint256 posValueUsdc = AerodromeLib.sharesToUsdc(pos.shares, execPrice18, cfg.assetDecimals);
            uint256 posDebtUsdc = Math.mulDiv(pos.debtShares, idx, BrokexTypes.RAY, Math.Rounding.Ceil);
            if (posValueUsdc == 0 || Math.mulDiv(posDebtUsdc, BrokexTypes.BPS, posValueUsdc) > cfg.longMaxLtvBps) {
                revert BrokexTypes.LtvExceedsMax();
            }
        }
    }

    function closeLong(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 minUsdcOut,
        uint48 deadline,
        bool fromReservation,
        uint64 expectedEpoch
    ) external onlyRouter nonReentrant returns (uint256 usdcProceeds, uint256 execPrice18) {
        (usdcProceeds, execPrice18,) = _closeLongInternal(
            trader, asset, sharesToClose, minUsdcOut, deadline, false, false, fromReservation, expectedEpoch, false
        );
    }

    /// @notice Creates an irrevocable PendingLongClose when free physical shares are currently borrowed by shorts.
    function requestPendingClose(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 minUsdcOut,
        uint48 deadline
    ) external onlyRouter nonReentrant {
        if (deadline <= block.timestamp) revert BrokexTypes.DeadlineExpired();
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        if (sharesToClose == 0 || sharesToClose > pos.shares - pos.reservedCloseShares) {
            revert BrokexTypes.InsufficientPosition();
        }
        if (pendingCloses[trader][asset].shares != 0) revert BrokexTypes.PendingCloseExists();

        uint256 freeShares = totalLongShares[asset] - totalBorrowedShares[asset];
        if (freeShares >= sharesToClose + pendingRecallShares[asset]) {
            revert BrokexTypes.NoRecallNeeded();
        }

        pos.reservedCloseShares += sharesToClose;
        pendingRecallShares[asset] += sharesToClose;
        pendingCloses[trader][asset] =
            BrokexTypes.PendingLongClose({shares: sharesToClose, minUsdcOut: minUsdcOut, deadline: deadline});

        emit PendingLongCloseCreated(trader, asset, sharesToClose, minUsdcOut, deadline);
    }

    /// @notice Executes a PendingLongClose once recalled shares are available (callable by trader or any Keeper).
    ///         Defensively caps execution to min(req.shares, currentPositionShares) and adapts minUsdcOut proportionally.
    function executePendingLongClose(address asset, address trader, uint48 deadline) external nonReentrant {
        BrokexTypes.PendingLongClose memory req = pendingCloses[trader][asset];
        if (req.shares == 0) revert BrokexTypes.NoPendingClose();
        if (block.timestamp > req.deadline || block.timestamp > deadline) revert BrokexTypes.DeadlineExpired();

        delete pendingCloses[trader][asset];

        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        uint128 curShares = pos.shares;
        if (curShares == 0) {
            uint256 remPend = pendingRecallShares[asset];
            pendingRecallShares[asset] = remPend > req.shares ? remPend - req.shares : 0;
            emit PendingLongCloseAdjusted(trader, asset, req.shares, 0, 0);
            return;
        }

        uint128 actualShares = req.shares <= curShares ? req.shares : curShares;
        uint128 adjustedMinOut = req.minUsdcOut;
        if (actualShares < req.shares) {
            uint128 excess = req.shares - actualShares;
            uint256 remPend = pendingRecallShares[asset];
            pendingRecallShares[asset] = remPend > excess ? remPend - excess : 0;
            pos.reservedCloseShares -= excess > pos.reservedCloseShares ? pos.reservedCloseShares : excess;
            adjustedMinOut = uint128(Math.mulDiv(req.minUsdcOut, actualShares, req.shares));
            emit PendingLongCloseAdjusted(trader, asset, req.shares, actualShares, adjustedMinOut);
        }

        _closeLongInternal(trader, asset, actualShares, adjustedMinOut, req.deadline, false, false, false, 0, true);
    }

    /// @notice Cleanly expires a PendingLongClose past its deadline and releases all reservations (permissionless).
    function expirePendingLongClose(address asset, address trader) external nonReentrant {
        BrokexTypes.PendingLongClose memory req = pendingCloses[trader][asset];
        if (req.shares == 0) revert BrokexTypes.NoPendingClose();
        if (block.timestamp <= req.deadline) revert BrokexTypes.PendingCloseNotExpired();

        delete pendingCloses[trader][asset];
        pendingRecallShares[asset] -= req.shares;

        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        uint128 toRelease = req.shares > pos.reservedCloseShares ? pos.reservedCloseShares : req.shares;
        pos.reservedCloseShares -= toRelease;

        emit PendingLongCloseExpired(trader, asset, req.shares);
    }

    /// @notice Adds USDC margin to a long position by repaying debt directly to BrokexVault.
    function addMargin(address trader, address asset, uint128 amountUsdc)
        external
        onlyRouter
        nonReentrant
        returns (uint256 debtRepaid)
    {
        uint256 idx = accrueLongInterest();
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        if (pos.shares == 0) revert BrokexTypes.InsufficientPosition();

        uint256 currentDebt = Math.mulDiv(pos.debtShares, idx, BrokexTypes.RAY, Math.Rounding.Ceil);
        debtRepaid = Math.min(uint256(amountUsdc), currentDebt);
        uint256 refund = uint256(amountUsdc) - debtRepaid;

        if (debtRepaid > 0) {
            uint256 sharesToBurn = debtRepaid == currentDebt
                ? pos.debtShares
                : Math.mulDiv(debtRepaid, BrokexTypes.RAY, idx, Math.Rounding.Floor);
            if (sharesToBurn > pos.debtShares) sharesToBurn = pos.debtShares;

            pos.debtShares -= uint128(sharesToBurn);
            totalLongDebtShares -= sharesToBurn;
            totalAssetLongDebtShares[asset] -= sharesToBurn;

            address vaultAddr = registry.vault();
            usdc.safeTransfer(vaultAddr, debtRepaid);
            IBrokexVault(vaultAddr).repayFromLong(debtRepaid, 0);
        }

        if (refund > 0) {
            usdc.safeTransfer(trader, refund);
        }

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        _syncPositionProvision(trader, asset, cfg, idx);

        emit MarginAdded(trader, asset, true, debtRepaid);
    }

    function reserveShares(address trader, address asset, uint128 shares)
        external
        onlyRouter
        returns (uint64 positionEpoch)
    {
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        if (shares == 0 || shares > pos.shares - pos.reservedCloseShares) {
            revert BrokexTypes.InsufficientPosition();
        }
        pos.reservedCloseShares += shares;
        return pos.positionEpoch;
    }

    function releaseShares(address trader, address asset, uint128 shares, uint64 expectedEpoch) external onlyRouter {
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        if (pos.positionEpoch != expectedEpoch || pos.shares == 0) return;
        uint128 toRelease = shares > pos.reservedCloseShares ? pos.reservedCloseShares : shares;
        pos.reservedCloseShares -= toRelease;
    }

    // -------------------------------------------------------------------------
    // Keeper Operations: Liquidations, Short Recalls, Credit Provision Updates
    // -------------------------------------------------------------------------

    /// @notice Permissionless liquidation of an unhealthy long position (full by default, partial allowed).
    ///         Enforces protocol maxLiquidationSlippageBps against risk price; Keeper may pass a stricter minUsdcOut.
    function liquidateLong(
        address asset,
        address trader,
        uint128 sharesToLiquidate,
        uint128 minUsdcOut,
        uint48 deadline
    ) external nonReentrant {
        accrueLongInterest();
        BrokexTypes.LongHealth memory h = getLongHealth(trader, asset);
        if (!h.liquidatable) revert BrokexTypes.NotLiquidatable();

        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        uint128 qty = sharesToLiquidate == 0 ? pos.shares : sharesToLiquidate;
        if (qty == 0 || qty > pos.shares) revert BrokexTypes.InsufficientPosition();

        uint128 effectiveMinOut = _boundLongLiqMinOut(asset, qty, h.price18, minUsdcOut);

        (, uint256 execPrice18, uint256 badDebt) =
            _closeLongInternal(trader, asset, qty, effectiveMinOut, deadline, true, false, false, 0, false);

        emit Liquidated(trader, asset, true, msg.sender, qty, execPrice18, badDebt);
    }

    function _boundLongLiqMinOut(address asset, uint128 qty, uint256 riskPrice18, uint128 keeperMinOut)
        internal
        view
        returns (uint128)
    {
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        uint256 expectedUsdc = AerodromeLib.sharesToUsdc(qty, riskPrice18, cfg.assetDecimals);
        uint256 protocolMinOut =
            Math.mulDiv(expectedUsdc, BrokexTypes.BPS - cfg.maxLiquidationSlippageBps, BrokexTypes.BPS);
        return keeperMinOut > protocolMinOut ? keeperMinOut : uint128(protocolMinOut);
    }

    /// @notice Permissionless short recall when pending long closes exceed free physical share inventory.
    function recallShort(
        address asset,
        address shortTrader,
        uint128 sharesToRecall,
        uint128 maxUsdcIn,
        uint48 deadline
    ) external nonReentrant returns (uint128 actualReturned) {
        uint256 deficit = recallDeficit(asset);
        if (deficit == 0) revert BrokexTypes.NoRecallNeeded();
        if (sharesToRecall == 0 || sharesToRecall > deficit) revert BrokexTypes.InvalidParameter();

        actualReturned =
            IShortManager(registry.shortManager()).executeRecall(shortTrader, asset, sharesToRecall, maxUsdcIn, deadline);
        emit ShortRecalled(asset, shortTrader, msg.sender, actualReturned);
    }

    /// @notice Permissionless short recall specifically to unblock a liquidatable long position.
    function recallShortForLiquidation(
        address asset,
        address longTrader,
        address shortTrader,
        uint128 sharesToRecall,
        uint128 maxUsdcIn,
        uint48 deadline
    ) external nonReentrant returns (uint128 actualReturned) {
        accrueLongInterest();
        BrokexTypes.LongHealth memory h = getLongHealth(longTrader, asset);
        if (!h.liquidatable) revert BrokexTypes.NotLiquidatable();

        uint256 freeShares = totalLongShares[asset] - totalBorrowedShares[asset];
        uint256 longShares = _positions[longTrader][asset].shares;
        if (freeShares >= longShares) revert BrokexTypes.NoRecallNeeded();

        uint256 liqDeficit = longShares - freeShares;
        if (sharesToRecall == 0 || sharesToRecall > liqDeficit) revert BrokexTypes.InvalidParameter();

        actualReturned =
            IShortManager(registry.shortManager()).executeRecall(shortTrader, asset, sharesToRecall, maxUsdcIn, deadline);
        emit ShortRecalled(asset, shortTrader, msg.sender, actualReturned);
    }

    /// @notice Permissionless update of an individual long position's credit provision for Vault NAV accuracy.
    function updateLongProvision(address asset, address trader) external nonReentrant {
        uint256 idx = accrueLongInterest();
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        _syncPositionProvision(trader, asset, cfg, idx);
    }

    // -------------------------------------------------------------------------
    // Owner / Operator: Unconditional Forced Close & Owner Revenue Claim
    // -------------------------------------------------------------------------

    /// @notice Allows Owner or authorized Operator to force-close a long (full or partial) at any time.
    ///         Executes at real Aerodrome market price, applies standard fees/debt, returns surplus to trader.
    function forceCloseLong(
        address asset,
        address trader,
        uint128 sharesToClose,
        uint128 minUsdcOut,
        uint48 deadline
    ) external onlyOwnerOrOperator nonReentrant {
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        uint128 qty = sharesToClose == 0 ? pos.shares : sharesToClose;
        _closeLongInternal(trader, asset, qty, minUsdcOut, deadline, false, true, false, 0, false);
    }

    /// @notice Owner-only claim of realized BROKEX fee revenue from long opens/closes to Treasury.
    function claimRevenue() external onlyOwner nonReentrant {
        uint256 amount = brokexAccruedRevenue;
        if (amount == 0) revert BrokexTypes.NothingToClaim();
        brokexAccruedRevenue = 0;

        address treasuryAddr = registry.treasury();
        usdc.safeTransfer(treasuryAddr, amount);
        emit RevenueClaimed(treasuryAddr, amount);
    }

    // -------------------------------------------------------------------------
    // ShortManager-Only Share Lending & Verified Short Backstop Relay
    // -------------------------------------------------------------------------

    function borrowSharesForShort(address asset, uint128 shares) external onlyShortManager {
        if (shares == 0) revert BrokexTypes.ZeroAmount();
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);

        uint256 totalLong = totalLongShares[asset];
        uint256 reservedAndBorrowed = totalBorrowedShares[asset] + pendingRecallShares[asset];
        if (totalLong <= reservedAndBorrowed || shares > totalLong - reservedAndBorrowed) {
            revert BrokexTypes.InsufficientFreeShares();
        }

        uint256 newBorrowed = totalBorrowedShares[asset] + shares;
        if (Math.mulDiv(newBorrowed, BrokexTypes.BPS, totalLong) > cfg.maxShortBorrowBps) {
            revert BrokexTypes.ShortCapExceeded();
        }

        totalBorrowedShares[asset] = newBorrowed;
        IERC20(asset).safeTransfer(msg.sender, shares);
        emit SharesBorrowed(asset, shares, newBorrowed);
    }

    function returnSharesFromShort(address asset, uint128 shares) external onlyShortManager {
        if (shares == 0 || shares > totalBorrowedShares[asset]) revert BrokexTypes.InvalidParameter();

        uint256 newBorrowed = totalBorrowedShares[asset] - shares;
        // Verify exact physical shares are actually held by LongManager
        uint256 requiredPhysical = totalLongShares[asset] - newBorrowed;
        if (IERC20(asset).balanceOf(address(this)) < requiredPhysical) {
            revert BrokexTypes.InsufficientFreeShares();
        }

        totalBorrowedShares[asset] = newBorrowed;
        emit SharesReturned(asset, shares, newBorrowed);
    }

    /// @notice Verifies a short deficit request from ShortManager and relays it to BrokexVault.
    ///         ShortManager never interacts with BrokexVault directly.
    function requestShortBackstop(address asset, address, uint128 sharesClosed, uint256 deficitUsdc)
        external
        onlyShortManager
        returns (uint256 coveredUsdc)
    {
        if (sharesClosed == 0 || sharesClosed > totalBorrowedShares[asset] || deficitUsdc == 0) {
            revert BrokexTypes.InvalidParameter();
        }

        // Checkpoint long debt index before Vault assets decrease due to short backstop payout
        accrueLongInterest();

        coveredUsdc = IBrokexVault(registry.vault()).coverShortDeficit(deficitUsdc);
        if (coveredUsdc > 0) {
            usdc.safeTransfer(msg.sender, coveredUsdc);
        }
    }

    // -------------------------------------------------------------------------
    // Aerodrome CL Direct Swap Callback
    // -------------------------------------------------------------------------

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external override {
        if (msg.sender != _activeSwapPool || _activeSwapPool == address(0)) revert BrokexTypes.InvalidCallback();
        address tokenToPay = abi.decode(data, (address));
        uint256 amountToPay = amount0Delta > 0 ? uint256(amount0Delta) : uint256(amount1Delta);
        IERC20(tokenToPay).safeTransfer(msg.sender, amountToPay);
    }

    // -------------------------------------------------------------------------
    // Public Views (Vault NAV, Health, Inventory)
    // -------------------------------------------------------------------------

    function getPosition(address trader, address asset) external view returns (BrokexTypes.LongPosition memory) {
        return _positions[trader][asset];
    }

    function totalLongDebtUsdc() public view returns (uint256) {
        if (totalLongDebtShares == 0) return 0;
        return Math.mulDiv(totalLongDebtShares, previewLongDebtIndex(), BrokexTypes.RAY, Math.Rounding.Floor);
    }

    /// @notice Bounded O(N_assets) credit provision combining long and short individual + per-asset aggregate deficits.
    function totalCreditProvisionUsdc() external view returns (uint256 totalProv) {
        address[] memory assets = registry.getActiveAssets();
        uint256 idx = previewLongDebtIndex();

        for (uint256 i = 0; i < assets.length; ++i) {
            address a = assets[i];
            uint256 indivProv = assetLongProvisionUsdc[a];
            uint256 assetDebtShares = totalAssetLongDebtShares[a];

            if (assetDebtShares == 0) {
                totalProv += indivProv;
                continue;
            }

            BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(a);
            (bool ok, uint256 price18) = registry.tryGetRiskPrice18(a);
            uint256 aggProv = 0;
            if (ok && price18 > 0) {
                uint256 assetDebtUsdc = Math.mulDiv(assetDebtShares, idx, BrokexTypes.RAY, Math.Rounding.Ceil);
                uint256 grossVal = AerodromeLib.sharesToUsdc(totalLongShares[a], price18, cfg.assetDecimals);
                uint256 netVal = Math.mulDiv(grossVal, BrokexTypes.BPS - cfg.provisionHaircutBps, BrokexTypes.BPS);
                if (assetDebtUsdc > netVal) aggProv = assetDebtUsdc - netVal;
            }
            totalProv += Math.max(indivProv, aggProv);
        }

        address sm = registry.shortManager();
        if (sm != address(0)) {
            totalProv += IShortManager(sm).totalShortProvisionUsdc();
        }
    }

    function availableSharesForShort(address asset) external view returns (uint256) {
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        uint256 totalLong = totalLongShares[asset];
        if (totalLong == 0) return 0;

        uint256 capLimit = Math.mulDiv(totalLong, cfg.maxShortBorrowBps, BrokexTypes.BPS);
        uint256 borrowed = totalBorrowedShares[asset];
        uint256 capRemaining = capLimit > borrowed ? capLimit - borrowed : 0;

        uint256 reservedAndBorrowed = borrowed + pendingRecallShares[asset];
        uint256 physicalRemaining = totalLong > reservedAndBorrowed ? totalLong - reservedAndBorrowed : 0;

        return Math.min(capRemaining, physicalRemaining);
    }

    function recallDeficit(address asset) public view returns (uint256) {
        uint256 freeShares = totalLongShares[asset] - totalBorrowedShares[asset];
        uint256 pending = pendingRecallShares[asset];
        return pending > freeShares ? pending - freeShares : 0;
    }

    function getLongHealth(address trader, address asset) public view returns (BrokexTypes.LongHealth memory h) {
        BrokexTypes.LongPosition memory pos = _positions[trader][asset];
        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(asset);
        h.maintenanceMarginBps = BrokexTypes.BPS - cfg.longLiqLtvBps;
        if (pos.shares == 0) {
            h.healthFactorWad = type(uint256).max;
            return h;
        }

        h.price18 = registry.getRiskPrice18(asset);
        h.positionValueUsdc = AerodromeLib.sharesToUsdc(pos.shares, h.price18, cfg.assetDecimals);
        uint256 idx = previewLongDebtIndex();
        h.totalDebtUsdc = pos.debtShares == 0 ? 0 : Math.mulDiv(pos.debtShares, idx, BrokexTypes.RAY, Math.Rounding.Ceil);

        if (h.totalDebtUsdc == 0) {
            h.healthFactorWad = type(uint256).max;
            return h;
        }

        h.ltvBps =
            h.positionValueUsdc == 0 ? type(uint256).max : Math.mulDiv(h.totalDebtUsdc, BrokexTypes.BPS, h.positionValueUsdc);
        h.healthFactorWad =
            Math.mulDiv(h.positionValueUsdc * cfg.longLiqLtvBps, BrokexTypes.WAD, h.totalDebtUsdc * BrokexTypes.BPS);
        h.liquidationPrice18 = Math.mulDiv(
            h.totalDebtUsdc * BrokexTypes.BPS,
            AerodromeLib.priceScaleFactor(cfg.assetDecimals),
            uint256(pos.shares) * cfg.longLiqLtvBps,
            Math.Rounding.Ceil
        );
        h.liquidatable = h.healthFactorWad < BrokexTypes.WAD;
    }

    // -------------------------------------------------------------------------
    // Internal Close, Swap & Provision Logic
    // -------------------------------------------------------------------------

    struct CloseParams {
        address trader;
        address asset;
        uint128 sharesToClose;
        uint128 minUsdcOut;
        uint48 deadline;
        bool isLiquidation;
        bool isForced;
        bool fromReservation;
        uint64 expectedEpoch;
        bool fromPendingClose;
    }

    function _closeLongInternal(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 minUsdcOut,
        uint48 deadline,
        bool isLiquidation,
        bool isForced,
        bool fromReservation,
        uint64 expectedEpoch,
        bool fromPendingClose
    ) internal returns (uint256 usdcProceeds, uint256 execPrice18, uint256 badDebt) {
        return _executeCloseLong(
            CloseParams(
                trader,
                asset,
                sharesToClose,
                minUsdcOut,
                deadline,
                isLiquidation,
                isForced,
                fromReservation,
                expectedEpoch,
                fromPendingClose
            )
        );
    }

    function _executeCloseLong(CloseParams memory p)
        internal
        returns (uint256 usdcProceeds, uint256 execPrice18, uint256 badDebt)
    {
        if (block.timestamp > p.deadline) revert BrokexTypes.DeadlineExpired();
        uint256 idx = accrueLongInterest();

        BrokexTypes.LongPosition storage pos = _positions[p.trader][p.asset];
        if (p.sharesToClose == 0 || p.sharesToClose > pos.shares) revert BrokexTypes.InsufficientPosition();

        if (p.fromReservation) {
            if (pos.positionEpoch != p.expectedEpoch) revert BrokexTypes.OrderStaleEpoch();
            uint128 rel = p.sharesToClose > pos.reservedCloseShares ? pos.reservedCloseShares : p.sharesToClose;
            pos.reservedCloseShares -= rel;
        } else if (p.fromPendingClose) {
            uint128 rel = p.sharesToClose > pos.reservedCloseShares ? pos.reservedCloseShares : p.sharesToClose;
            pos.reservedCloseShares -= rel;
            pendingRecallShares[p.asset] -= p.sharesToClose;
        } else if (!p.isLiquidation && !p.isForced) {
            if (p.sharesToClose > pos.shares - pos.reservedCloseShares) {
                revert BrokexTypes.InsufficientPosition();
            }
        }

        // Physical inventory check: NEVER close shares currently lent to shorts
        if (totalLongShares[p.asset] - totalBorrowedShares[p.asset] < p.sharesToClose) {
            revert BrokexTypes.InsufficientFreeShares();
        }

        BrokexTypes.AssetConfig memory cfg = registry.getAssetConfig(p.asset);

        // Exact Input Stock -> USDC swap directly on Aerodrome CLPool
        usdcProceeds = _swapExactInput(cfg.pool, p.asset, !cfg.usdcIsToken0, p.sharesToClose);
        if (usdcProceeds < p.minUsdcOut) revert BrokexTypes.SlippageExceeded();

        execPrice18 = AerodromeLib.calcExecPrice18(usdcProceeds, p.sharesToClose, cfg.assetDecimals);
        if (!p.isLiquidation && !p.isForced) {
            registry.verifySwapExecution(p.asset, execPrice18);
        }

        // Proportional debt accounting
        uint256 debtDue;
        {
            uint256 debtSharesToBurn = p.sharesToClose == pos.shares
                ? pos.debtShares
                : Math.mulDiv(pos.debtShares, p.sharesToClose, pos.shares, Math.Rounding.Ceil);
            debtDue = debtSharesToBurn == 0 ? 0 : Math.mulDiv(debtSharesToBurn, idx, BrokexTypes.RAY, Math.Rounding.Ceil);

            pos.shares -= p.sharesToClose;
            pos.debtShares -= uint128(debtSharesToBurn);
            totalLongShares[p.asset] -= p.sharesToClose;
            totalLongDebtShares -= debtSharesToBurn;
            totalAssetLongDebtShares[p.asset] -= debtSharesToBurn;

            if (pos.shares == 0) {
                pos.reservedCloseShares = 0;
                pos.positionEpoch++;
                BrokexTypes.PendingLongClose memory pend = pendingCloses[p.trader][p.asset];
                if (pend.shares > 0) {
                    delete pendingCloses[p.trader][p.asset];
                    pendingRecallShares[p.asset] -= pend.shares;
                    emit PendingLongCloseAdjusted(p.trader, p.asset, pend.shares, 0, 0);
                }
            } else {
                BrokexTypes.PendingLongClose storage pend = pendingCloses[p.trader][p.asset];
                uint128 pendShares = pend.shares;
                if (pendShares > pos.shares) {
                    uint128 reduction = pendShares - pos.shares;
                    uint128 newMinOut = uint128(Math.mulDiv(pend.minUsdcOut, pos.shares, pendShares));
                    pend.shares = pos.shares;
                    pend.minUsdcOut = newMinOut;
                    pendingRecallShares[p.asset] -= reduction;
                    pos.reservedCloseShares -= reduction > pos.reservedCloseShares ? pos.reservedCloseShares : reduction;
                    emit PendingLongCloseAdjusted(p.trader, p.asset, pendShares, pos.shares, newMinOut);
                    pendShares = pos.shares;
                }
                if (pos.reservedCloseShares > pos.shares) {
                    pos.reservedCloseShares = pos.shares;
                } else if (pos.reservedCloseShares < pendShares) {
                    pos.reservedCloseShares = pendShares;
                }
            }
        }

        // Priority waterfall: 1) Principal + Interest to Vault, 2) Close fee, 3) Surplus to trader
        badDebt = _settleLongCloseWaterfall(p, usdcProceeds, debtDue, execPrice18);
        _syncPositionProvision(p.trader, p.asset, cfg, idx);
    }

    function _settleLongCloseWaterfall(CloseParams memory p, uint256 usdcProceeds, uint256 debtDue, uint256 execPrice18)
        internal
        returns (uint256 badDebt)
    {
        uint256 paidToVault = Math.min(usdcProceeds, debtDue);
        badDebt = debtDue - paidToVault;

        uint256 actualFee;
        uint256 traderPayout;
        {
            uint256 rem = usdcProceeds - paidToVault;
            BrokexTypes.FeeConfig memory fc = registry.getFeeConfig();
            actualFee = Math.min(rem, Math.mulDiv(usdcProceeds, fc.longCloseFeeBps, BrokexTypes.BPS));
            uint256 brokexFee = Math.mulDiv(actualFee, fc.longCloseBrokexShareBps, BrokexTypes.BPS);
            uint256 lpFee = actualFee - brokexFee;
            brokexAccruedRevenue += brokexFee;
            traderPayout = rem - actualFee;

            address vaultAddr = registry.vault();
            if (paidToVault > 0) {
                usdc.safeTransfer(vaultAddr, paidToVault);
            }
            if (paidToVault > 0 || badDebt > 0) {
                IBrokexVault(vaultAddr).repayFromLong(paidToVault, badDebt);
            }
            if (lpFee > 0) {
                usdc.safeTransfer(vaultAddr, lpFee);
                IBrokexVault(vaultAddr).depositLpFee(lpFee);
            }
            if (traderPayout > 0) {
                usdc.safeTransfer(p.trader, traderPayout);
            }
        }

        emit LongClosed(
            p.trader, p.asset, p.sharesToClose, usdcProceeds, paidToVault, badDebt, actualFee, traderPayout, execPrice18
        );
    }

    function _swapExactInput(address pool, address tokenIn, bool zeroForOne, uint256 amountIn)
        internal
        returns (uint256 amountOut)
    {
        uint160 sqrtPriceLimit = zeroForOne ? AerodromeLib.MIN_SQRT_RATIO + 1 : AerodromeLib.MAX_SQRT_RATIO - 1;

        _activeSwapPool = pool;
        (int256 amount0, int256 amount1) =
            IAerodromeCLPool(pool).swap(address(this), zeroForOne, int256(amountIn), sqrtPriceLimit, abi.encode(tokenIn));
        _activeSwapPool = address(0);

        // Fill or Kill: require full amountIn consumption and strictly positive output delta
        (int256 deltaIn, int256 deltaOut) = zeroForOne ? (amount0, amount1) : (amount1, amount0);
        if (deltaIn <= 0 || uint256(deltaIn) != amountIn || deltaOut >= 0) revert BrokexTypes.SlippageExceeded();
        amountOut = uint256(-deltaOut);
    }

    function _syncPositionProvision(address trader, address asset, BrokexTypes.AssetConfig memory cfg, uint256 idx)
        internal
    {
        BrokexTypes.LongPosition storage pos = _positions[trader][asset];
        uint256 newProv = 0;

        if (pos.shares > 0 && pos.debtShares > 0) {
            (bool ok, uint256 price18) = registry.tryGetRiskPrice18(asset);
            if (ok && price18 > 0) {
                uint256 debtUsdc = Math.mulDiv(pos.debtShares, idx, BrokexTypes.RAY, Math.Rounding.Ceil);
                uint256 grossVal = AerodromeLib.sharesToUsdc(pos.shares, price18, cfg.assetDecimals);
                uint256 netVal = Math.mulDiv(grossVal, BrokexTypes.BPS - cfg.provisionHaircutBps, BrokexTypes.BPS);
                if (debtUsdc > netVal) {
                    newProv = debtUsdc - netVal;
                }
            }
        }

        uint256 oldProv = pos.lastProvisionUsdc;
        if (newProv != oldProv) {
            totalLongProvisionUsdc = totalLongProvisionUsdc - oldProv + newProv;
            assetLongProvisionUsdc[asset] = assetLongProvisionUsdc[asset] - oldProv + newProv;
            pos.lastProvisionUsdc = uint128(newProv);
        }
    }
}
