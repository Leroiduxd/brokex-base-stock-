// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IBrokexRegistry} from "./interfaces/IBrokexRegistry.sol";
import {ILongManager} from "./interfaces/ILongManager.sol";
import {AaveV4Helper} from "./libraries/AaveV4Helper.sol";
import {BrokexTypes} from "./libraries/BrokexTypes.sol";

/// @title BrokexVault
/// @notice ERC-4626 LP capital vault (`brkUSDC`, decimalsOffset = 3 -> 9 decimals) with strict FIFO asynchronous
///         withdrawal queue, independent Aave V4 USDC yield compartment, long lending, and LongManager-verified
///         short backstop that NEVER touches FIFO withdrawal reserves.
contract BrokexVault is ERC4626, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_FIFO_BATCH = 50;

    struct WithdrawalRequest {
        address owner;
        uint128 sharesRemaining;
        uint48 requestedAt;
    }

    IBrokexRegistry public immutable registry;

    uint256 public totalQueuedShares;
    uint256 public queueHead;
    uint256 public queueTail;
    mapping(uint256 => WithdrawalRequest) public withdrawalQueue;

    // Fallback pull bucket only populated if a direct USDC transfer to an LP reverts (e.g., USDC blacklist)
    uint256 public totalUnclaimedUsdc;
    mapping(address => uint256) public claimableUsdc;

    // Informational cumulative realized losses (already reflected directly in NAV asset balances)
    uint256 public cumulativeRealizedLongBadDebt;
    uint256 public cumulativeRealizedShortBackstop;

    // --- Events ---
    event WithdrawalRequested(uint256 indexed requestId, address indexed owner, uint256 shares);
    event WithdrawalProcessed(
        uint256 indexed requestId,
        address indexed owner,
        uint256 sharesBurned,
        uint256 assetsPaid,
        bool completed
    );
    event AaveDeposited(uint256 amount);
    event AaveWithdrawn(uint256 amount);
    event LongDebtLent(uint256 amount);
    event LongDebtRepaid(uint256 repaidUsdc, uint256 badDebtUsdc);
    event ShortBackstopCovered(uint256 deficitUsdc);

    modifier onlyLongManager() {
        if (msg.sender != registry.longManager()) revert BrokexTypes.Unauthorized();
        _;
    }

    constructor(address registry_)
        ERC20("Brokex USDC Vault", "brkUSDC")
        ERC4626(IERC20(IBrokexRegistry(registry_).usdc()))
    {
        if (registry_ == address(0)) revert BrokexTypes.ZeroAddress();
        registry = IBrokexRegistry(registry_);
    }

    // -------------------------------------------------------------------------
    // ERC-4626 Core & NAV Accounting (decimalsOffset = 3 -> brkUSDC has 9 dec)
    // -------------------------------------------------------------------------

    function _decimalsOffset() internal pure override returns (uint8) {
        return 3;
    }

    /// @notice Exact LP Net Asset Value:
    ///         (idle USDC excluding unclaimed fallback) + real Aave V4 supply + long receivables (incl. accrued interest)
    ///         minus bounded credit provisions. Strictly excludes short collateral, short Aave yield, and BROKEX revenue.
    function totalAssets() public view override returns (uint256) {
        uint256 gross = vaultGrossAssetsWithoutLongDebt();
        address lm = registry.longManager();
        if (lm != address(0)) {
            gross += ILongManager(lm).totalLongDebtUsdc();
            uint256 provisions = ILongManager(lm).totalCreditProvisionUsdc();
            return gross > provisions ? gross - provisions : 0;
        }
        return gross;
    }

    /// @notice Vault assets excluding long receivables (used by LongManager to compute utilization without recursion).
    function vaultGrossAssetsWithoutLongDebt() public view returns (uint256) {
        return _idleUsdc() + aaveSuppliedAssets();
    }

    function deposit(uint256 assets, address receiver) public override nonReentrant returns (uint256) {
        _accrueLongInterest();
        return super.deposit(assets, receiver);
    }

    function mint(uint256 shares, address receiver) public override nonReentrant returns (uint256) {
        _accrueLongInterest();
        return super.mint(shares, receiver);
    }

    /// @notice Instant withdrawals are ONLY allowed when the FIFO queue is empty and within liquid funds.
    function maxWithdraw(address owner) public view override returns (uint256) {
        if (totalQueuedShares > 0) return 0;
        uint256 ownerAssets = _convertToAssets(balanceOf(owner), Math.Rounding.Floor);
        return Math.min(ownerAssets, _instantLiquidUsdc());
    }

    function maxRedeem(address owner) public view override returns (uint256) {
        if (totalQueuedShares > 0) return 0;
        uint256 ownerShares = balanceOf(owner);
        uint256 maxLiqShares = _convertToShares(_instantLiquidUsdc(), Math.Rounding.Floor);
        return Math.min(ownerShares, maxLiqShares);
    }

    function withdraw(uint256 assets, address receiver, address owner)
        public
        override
        nonReentrant
        returns (uint256)
    {
        _accrueLongInterest();
        if (totalQueuedShares > 0) revert BrokexTypes.QueueNotEmpty();
        return super.withdraw(assets, receiver, owner);
    }

    function redeem(uint256 shares, address receiver, address owner) public override nonReentrant returns (uint256) {
        _accrueLongInterest();
        if (totalQueuedShares > 0) revert BrokexTypes.QueueNotEmpty();
        return super.redeem(shares, receiver, owner);
    }

    function _withdraw(address caller, address receiver, address owner, uint256 assets, uint256 shares)
        internal
        override
    {
        uint256 idle = _idleUsdc();
        if (idle < assets) {
            _withdrawFromAave(assets - idle);
            if (_idleUsdc() < assets) revert BrokexTypes.InsufficientVaultLiquidity();
        }
        super._withdraw(caller, receiver, owner, assets, shares);
    }

    // -------------------------------------------------------------------------
    // Asynchronous FIFO Withdrawal Queue (Always Available)
    // -------------------------------------------------------------------------

    /// @notice Places LP brkUSDC shares into the FIFO queue. Shares remain unburned and continue
    ///         to participate in all Vault gains and losses until actual payment.
    function requestRedeem(uint256 shares) external nonReentrant returns (uint256 requestId) {
        if (shares == 0) revert BrokexTypes.ZeroAmount();
        _accrueLongInterest();

        _transfer(msg.sender, address(this), shares);

        requestId = queueTail++;
        withdrawalQueue[requestId] = WithdrawalRequest({
            owner: msg.sender,
            sharesRemaining: uint128(shares),
            requestedAt: uint48(block.timestamp)
        });
        totalQueuedShares += shares;

        emit WithdrawalRequested(requestId, msg.sender, shares);
    }

    /// @notice Permissionless Keeper function to process pending FIFO withdrawal requests in strict order.
    ///         Supports partial payment of the head request while never skipping ahead.
    function processWithdrawals(uint256 maxRequests)
        external
        nonReentrant
        returns (uint256 processedCount, uint256 totalPaidUsdc)
    {
        if (maxRequests == 0 || maxRequests > MAX_FIFO_BATCH) revert BrokexTypes.InvalidParameter();
        if (totalQueuedShares == 0) return (0, 0);

        _accrueLongInterest();

        // Pull from Aave if local idle USDC cannot cover queued obligations
        uint256 totalNeeded = _convertToAssets(totalQueuedShares, Math.Rounding.Ceil);
        uint256 idle = _idleUsdc();
        if (idle < totalNeeded) {
            _withdrawFromAave(totalNeeded - idle);
            idle = _idleUsdc();
        }

        while (processedCount < maxRequests && queueHead < queueTail && idle > 0) {
            uint256 reqId = queueHead;
            WithdrawalRequest storage req = withdrawalQueue[reqId];
            uint256 sharesRem = req.sharesRemaining;
            if (sharesRem == 0) {
                queueHead++;
                continue;
            }

            uint256 assetsOwed = _convertToAssets(sharesRem, Math.Rounding.Floor);
            if (assetsOwed == 0) {
                // Dust shares worth 0 USDC: burn and advance
                _burn(address(this), sharesRem);
                totalQueuedShares -= sharesRem;
                req.sharesRemaining = 0;
                queueHead++;
                processedCount++;
                emit WithdrawalProcessed(reqId, req.owner, sharesRem, 0, true);
                continue;
            }

            if (idle >= assetsOwed) {
                // Full settlement of head request
                _burn(address(this), sharesRem);
                totalQueuedShares -= sharesRem;
                req.sharesRemaining = 0;
                queueHead++;
                idle -= assetsOwed;
                totalPaidUsdc += assetsOwed;
                processedCount++;

                _payoutOrCredit(req.owner, assetsOwed);
                emit WithdrawalProcessed(reqId, req.owner, sharesRem, assetsOwed, true);
            } else {
                // Partial settlement of head request — stop immediately to preserve strict FIFO order
                uint256 sharesToBurn = Math.min(sharesRem, _convertToShares(idle, Math.Rounding.Floor));
                if (sharesToBurn == 0) break;

                uint256 payout = Math.min(idle, _convertToAssets(sharesToBurn, Math.Rounding.Floor));
                if (payout == 0) break;

                _burn(address(this), sharesToBurn);
                totalQueuedShares -= sharesToBurn;
                req.sharesRemaining = uint128(sharesRem - sharesToBurn);
                idle -= payout;
                totalPaidUsdc += payout;
                processedCount++;

                _payoutOrCredit(req.owner, payout);
                emit WithdrawalProcessed(reqId, req.owner, sharesToBurn, payout, false);
                break;
            }
        }
    }

    /// @notice Pull-claim fallback if direct USDC transfer failed during FIFO processing.
    function claimWithdrawal() external nonReentrant {
        uint256 amount = claimableUsdc[msg.sender];
        if (amount == 0) revert BrokexTypes.NothingToClaim();
        claimableUsdc[msg.sender] = 0;
        totalUnclaimedUsdc -= amount;
        IERC20(asset()).safeTransfer(msg.sender, amount);
    }

    // -------------------------------------------------------------------------
    // LongManager-Only Lending & Verified Short Backstop
    // -------------------------------------------------------------------------

    /// @notice Lends USDC to LongManager for a leveraged long, strictly protecting FIFO withdrawal reserves.
    function borrowForLong(uint256 amount) external onlyLongManager nonReentrant {
        if (amount == 0) revert BrokexTypes.ZeroAmount();
        uint256 reservedFifo = queuedWithdrawalAssets();
        uint256 avail = availableLiquidityForNewLongs();
        if (amount > avail) revert BrokexTypes.InsufficientVaultLiquidity();

        uint256 idle = _idleUsdc();
        uint256 neededLocal = amount + reservedFifo;
        if (idle < neededLocal) {
            _withdrawFromAave(neededLocal - idle);
            idle = _idleUsdc();
            if (idle < neededLocal) revert BrokexTypes.InsufficientVaultLiquidity();
        }

        IERC20(asset()).safeTransfer(msg.sender, amount);
        emit LongDebtLent(amount);
    }

    /// @notice Records repayment and any realized long bad debt from LongManager.
    ///         LongManager transfers `repaidUsdc` to the Vault prior to calling this function.
    function repayFromLong(uint256 repaidUsdc, uint256 realizedBadDebtUsdc) external onlyLongManager nonReentrant {
        if (realizedBadDebtUsdc > 0) {
            cumulativeRealizedLongBadDebt += realizedBadDebtUsdc;
        }
        emit LongDebtRepaid(repaidUsdc, realizedBadDebtUsdc);
    }

    /// @notice Notification hook for LP fee deposits from LongManager.
    function depositLpFee(uint256 amount) external onlyLongManager nonReentrant {
        // USDC already transferred by LongManager; NAV reflects increased idle balance automatically.
        if (amount == 0) return;
    }

    /// @notice Covers a LongManager-verified short bad-debt deficit WITHOUT EVER touching FIFO reserves.
    function coverShortDeficit(uint256 deficitUsdc)
        external
        onlyLongManager
        nonReentrant
        returns (uint256 coveredUsdc)
    {
        if (deficitUsdc == 0) return 0;

        uint256 reservedFifo = queuedWithdrawalAssets();
        uint256 avail = availableLiquidityForBackstop();
        if (deficitUsdc > avail) revert BrokexTypes.BackstopInsufficient();

        uint256 idle = _idleUsdc();
        uint256 neededLocal = deficitUsdc + reservedFifo;
        if (idle < neededLocal) {
            _withdrawFromAave(neededLocal - idle);
            idle = _idleUsdc();
            if (idle < neededLocal) revert BrokexTypes.BackstopInsufficient();
        }

        cumulativeRealizedShortBackstop += deficitUsdc;
        IERC20(asset()).safeTransfer(msg.sender, deficitUsdc);
        emit ShortBackstopCovered(deficitUsdc);
        return deficitUsdc;
    }

    // -------------------------------------------------------------------------
    // Independent Aave V4 Compartment (Permissionless Keeper Rebalancing)
    // -------------------------------------------------------------------------

    /// @notice Permissionless Keeper rebalancing of Vault idle USDC <-> Aave V4.
    ///         Never deposits funds required by the FIFO withdrawal queue.
    function rebalanceAave() external nonReentrant {
        _accrueLongInterest();

        address spoke = registry.aaveSpoke();
        if (spoke == address(0)) return;

        BrokexTypes.AaveCompartmentConfig memory cfg = registry.getVaultAaveConfig();
        if (!registry.globalAaveEnabled() || !cfg.enabled) {
            _withdrawFromAave(type(uint256).max);
            return;
        }

        (uint256 utilBps,) = AaveV4Helper.hubStatus(registry.aaveHub(), registry.aaveUsdcAssetId());

        // Preventive withdrawal if Aave utilization breaches critical threshold
        if (utilBps >= cfg.criticalUtilWithdrawBps) {
            _withdrawFromAave(type(uint256).max);
            return;
        }

        uint256 reservedFifo = queuedWithdrawalAssets();
        uint256 idle = _idleUsdc();
        uint256 supplied = aaveSuppliedAssets();
        uint256 grossLiquid = idle + supplied;
        uint256 freeForStrategy = grossLiquid > reservedFifo ? grossLiquid - reservedFifo : 0;
        uint256 targetLocal = reservedFifo + Math.mulDiv(freeForStrategy, cfg.localReserveBps, BrokexTypes.BPS);

        if (idle < targetLocal) {
            _withdrawFromAave(targetLocal - idle);
        } else if (idle > targetLocal && utilBps < cfg.maxUtilStopDepositBps) {
            uint256 surplus = idle - targetLocal;
            if (surplus >= cfg.minDepositUsdc) {
                uint256 actual = AaveV4Helper.supply(asset(), spoke, registry.aaveUsdcReserveId(), surplus);
                if (actual > 0) emit AaveDeposited(actual);
            }
        }
    }

    /// @notice Permissionless recovery of remaining Vault USDC from Aave V4 when Aave is disabled.
    function withdrawFromAaveOnDisable() external nonReentrant returns (uint256 withdrawn) {
        BrokexTypes.AaveCompartmentConfig memory cfg = registry.getVaultAaveConfig();
        if (registry.globalAaveEnabled() && cfg.enabled) revert BrokexTypes.Unauthorized();
        _accrueLongInterest();
        return _withdrawFromAave(type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // Public Liquidity & Aave Views
    // -------------------------------------------------------------------------

    function queuedWithdrawalAssets() public view returns (uint256) {
        if (totalQueuedShares == 0) return 0;
        return _convertToAssets(totalQueuedShares, Math.Rounding.Ceil);
    }

    function availableLiquidityForNewLongs() public view returns (uint256) {
        uint256 liquid = _instantLiquidUsdc();
        uint256 reservedFifo = queuedWithdrawalAssets();
        return liquid > reservedFifo ? liquid - reservedFifo : 0;
    }

    function availableLiquidityForBackstop() public view returns (uint256) {
        return availableLiquidityForNewLongs();
    }

    function aaveSuppliedAssets() public view returns (uint256) {
        return AaveV4Helper.suppliedAssets(registry.aaveSpoke(), registry.aaveUsdcReserveId(), address(this));
    }

    function aaveUtilizationBps() public view returns (uint256) {
        (uint256 utilBps,) = AaveV4Helper.hubStatus(registry.aaveHub(), registry.aaveUsdcAssetId());
        return utilBps;
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _idleUsdc() internal view returns (uint256) {
        uint256 bal = IERC20(asset()).balanceOf(address(this));
        return bal > totalUnclaimedUsdc ? bal - totalUnclaimedUsdc : 0;
    }

    function _instantLiquidUsdc() internal view returns (uint256) {
        uint256 idle = _idleUsdc();
        uint256 supplied = aaveSuppliedAssets();
        if (supplied == 0) return idle;
        (, uint256 hubLiq) = AaveV4Helper.hubStatus(registry.aaveHub(), registry.aaveUsdcAssetId());
        return idle + Math.min(supplied, hubLiq);
    }

    function _withdrawFromAave(uint256 amount) internal returns (uint256 actual) {
        actual = AaveV4Helper.withdraw(
            asset(),
            registry.aaveSpoke(),
            registry.aaveHub(),
            registry.aaveUsdcReserveId(),
            registry.aaveUsdcAssetId(),
            amount
        );
        if (actual > 0) emit AaveWithdrawn(actual);
    }

    function _accrueLongInterest() internal {
        address lm = registry.longManager();
        if (lm != address(0)) {
            ILongManager(lm).accrueLongInterest();
        }
    }

    function _payoutOrCredit(address recipient, uint256 amount) internal {
        if (amount == 0) return;
        // Direct transfer with pull-claim fallback if recipient is USDC-blacklisted
        (bool ok, bytes memory ret) =
            asset().call(abi.encodeWithSelector(IERC20.transfer.selector, recipient, amount));
        bool transferred = ok && (ret.length == 0 || abi.decode(ret, (bool)));
        if (!transferred) {
            claimableUsdc[recipient] += amount;
            totalUnclaimedUsdc += amount;
        }
    }
}
