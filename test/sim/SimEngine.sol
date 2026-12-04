// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {BrokexRegistry} from "../../src/BrokexRegistry.sol";
import {BrokexVault} from "../../src/BrokexVault.sol";
import {BrokexRouter} from "../../src/BrokexRouter.sol";
import {LongManager} from "../../src/LongManager.sol";
import {ShortManager} from "../../src/ShortManager.sol";
import {BrokexTypes} from "../../src/libraries/BrokexTypes.sol";
import {AerodromeLib} from "../../src/libraries/AerodromeLib.sol";

import {MockERC20} from "../mocks/MockERC20.sol";
import {MockAerodromeCLPool} from "../mocks/MockAerodromeCLPool.sol";
import {MockChainlinkAggregator} from "../mocks/MockChainlinkAggregator.sol";
import {MockAaveV4Hub, MockAaveV4Spoke} from "../mocks/MockAaveV4.sol";

/// @title SimEngine
/// @notice Independent accounting model, PRNG-driven transaction generator, revert-atomicity checker,
///         and exhaustive invariant verifier (Categories A-F) for BROKEX V1 massive financial simulations.
abstract contract SimEngine is Test {
    uint256 internal constant RAY = 1e27;
    uint256 internal constant WAD = 1e18;
    uint256 internal constant BPS = 10_000;

    struct AssetCtx {
        MockERC20 token;
        MockAerodromeCLPool pool;
        MockChainlinkAggregator feed;
        uint256 price18;
        uint8 decimals;
        uint256 initialPoolUsdc;
    }

    struct SimStats {
        uint256 totalOps;
        uint256 successOps;
        uint256 revertOps;
        uint256 maxNavGap;
        uint256 maxIndivVsGlobalDebtGap;
        uint256 maxPhysicalVsAccGap;
        uint256 maxLpFairPriceDriftWad;
        uint256 minLpPriceWad;
        uint256 maxLpPriceWad;
        uint256 initialLpPriceWad;
        uint256 finalLpPriceWad;
        uint256 initialNav;
        uint256 finalNav;
        uint256 aaveYieldInjected;
        uint256 invariantViolations;
        uint256 partialRevertMutations;
        uint256 firstViolationCode;
        uint256 aave1WeiRoundings;
        uint256 cntDeposits;
        uint256 cntWithdrawals;
        uint256 cntFifoOps;
        uint256 cntLongOpens;
        uint256 cntLongCloses;
        uint256 cntLongLiqs;
        uint256 cntShortOpens;
        uint256 cntShortCloses;
        uint256 cntShortRecalls;
        uint256 cntShortLiqs;
        uint256 cntAaveOps;
        uint256 cntOrderOps;
        uint256 cntTimeWarps;
        uint256 cntLongMarginAdds;
        uint256 cntShortMarginAdds;
        uint256 cntRevenueClaims;
        uint256 cntAdminChanges;
        uint256 cntForceAndPendingCloses;
    }

    struct StateSnapshot {
        uint256 totalAssets;
        uint256 totalSupply;
        uint256 totalQueuedShares;
        uint256 queueHead;
        uint256 queueTail;
        uint256 vaultUsdc;
        uint256 longUsdc;
        uint256 shortUsdc;
        uint256 routerUsdc;
        uint256 totalLongDebtShares;
        uint256 longRevenue;
        uint256 totalShortCollat;
    }

    MockERC20 internal usdc;
    MockAaveV4Hub internal aaveHub;
    MockAaveV4Spoke internal aaveSpoke;

    BrokexRegistry internal registry;
    BrokexVault internal vault;
    BrokexRouter internal router;
    LongManager internal longManager;
    ShortManager internal shortManager;

    address internal owner = makeAddr("sim_owner");
    address internal operator = makeAddr("sim_operator");
    address internal treasury = makeAddr("sim_treasury");
    address internal keeper = makeAddr("sim_keeper");

    AssetCtx[] internal assets;
    address[] internal lps;
    address[] internal traders;
    uint256[] internal openOrderIds;
    uint256 internal prngState;
    uint256 internal initialMintedUsdc;

    SimStats public stats;

    // -------------------------------------------------------------------------
    // Setup Helpers
    // -------------------------------------------------------------------------

    function _initProtocol(uint256 initialCapitalUsdc, uint256 numLps, uint256 numTraders, bool aaveEnabled) internal {
        delete assets;
        delete lps;
        delete traders;
        delete openOrderIds;
        delete stats;
        initialMintedUsdc = 0;

        vm.warp(1_796_000_000);

        usdc = new MockERC20("USD Coin", "USDC", 6);
        aaveHub = new MockAaveV4Hub(address(usdc));
        aaveSpoke = new MockAaveV4Spoke(address(usdc), address(aaveHub));

        vm.startPrank(owner);
        registry = new BrokexRegistry(address(usdc), owner, treasury, operator);
        vault = new BrokexVault(address(registry));
        router = new BrokexRouter(address(registry));
        longManager = new LongManager(address(registry));
        shortManager = new ShortManager(address(registry));

        registry.setCoreContracts(address(router), address(vault), address(longManager), address(shortManager));
        registry.setFeeConfig(
            BrokexTypes.FeeConfig({
                longOpenFeeBps: 10,
                longCloseFeeBps: 10,
                longOpenBrokexShareBps: 5000,
                longCloseBrokexShareBps: 5000,
                shortOpenFeeBps: 10,
                shortCloseFeeBps: 10
            })
        );
        registry.setLongRateConfig(
            BrokexTypes.LongRateConfig({
                minAprBps: 200,
                optimalAprBps: 800,
                maxAprBps: 4000,
                optimalUtilizationBps: 8000
            })
        );

        registry.setAaveAddresses(address(aaveSpoke), 7);
        registry.setVaultAaveConfig(
            BrokexTypes.AaveCompartmentConfig({
                enabled: aaveEnabled,
                localReserveBps: 2000,
                maxUtilStopDepositBps: 8500,
                criticalUtilWithdrawBps: 9200,
                minDepositUsdc: 10e6
            })
        );
        registry.setShortAaveConfig(
            BrokexTypes.AaveCompartmentConfig({
                enabled: aaveEnabled,
                localReserveBps: 2000,
                maxUtilStopDepositBps: 8500,
                criticalUtilWithdrawBps: 9200,
                minDepositUsdc: 10e6
            })
        );
        if (aaveEnabled) {
            registry.setGlobalAaveEnabled(true);
        }
        vm.stopPrank();

        // 3 distinct tokenized assets (8 dec, 8 dec, 6 dec)
        _addAsset("NVIDIA Tokenized", "NVDAc", 8, 150e18);
        _addAsset("Apple Tokenized", "AAPLc", 8, 220e18);
        _addAsset("Microsoft Tokenized", "MSFTc", 6, 400e18);

        // Create LPs and Traders
        uint256 lpMint = initialCapitalUsdc > 10_000e6 ? initialCapitalUsdc * 10 : 500_000e6;
        for (uint256 i = 0; i < numLps; ++i) {
            address a = address(uint160(0x10000 + i));
            lps.push(a);
            usdc.mint(a, lpMint);
            initialMintedUsdc += lpMint;
            vm.prank(a);
            usdc.approve(address(vault), type(uint256).max);
        }

        uint256 traderMint = initialCapitalUsdc > 10_000e6 ? initialCapitalUsdc * 5 : 200_000e6;
        for (uint256 i = 0; i < numTraders; ++i) {
            address t = address(uint160(0x20000 + i));
            traders.push(t);
            usdc.mint(t, traderMint);
            initialMintedUsdc += traderMint;
            vm.prank(t);
            usdc.approve(address(router), type(uint256).max);
        }

        // Initial LP deposit with exact campaign capital
        vm.prank(lps[0]);
        vault.deposit(initialCapitalUsdc, lps[0]);

        uint256 p0 = _lpPriceWad();
        stats.initialLpPriceWad = p0;
        stats.minLpPriceWad = p0;
        stats.maxLpPriceWad = p0;
        stats.initialNav = vault.totalAssets();
    }

    function _addAsset(string memory name_, string memory sym_, uint8 dec_, uint256 initPrice18) internal {
        MockERC20 tok = new MockERC20(name_, sym_, dec_);
        MockAerodromeCLPool pool = new MockAerodromeCLPool(address(usdc), address(tok), initPrice18);
        MockChainlinkAggregator feed = new MockChainlinkAggregator(8, int256(initPrice18 / 1e10));

        uint256 poolUsdc = 100_000_000e6;
        usdc.mint(address(pool), poolUsdc);
        tok.mint(address(pool), 1_000_000 * (10 ** dec_));

        bool usdcIs0 = pool.usdcIsToken0();
        vm.prank(owner);
        registry.registerAsset(
            address(tok),
            BrokexTypes.AssetConfig({
                pool: address(pool),
                chainlinkFeed: address(feed),
                chainlinkMaxAge: 86400,
                twapWindowSeconds: 300,
                maxDeviationBps: 500,
                minLeverageBps: 10_000,
                maxLongLeverageBps: 20_000,
                maxShortLeverageBps: 20_000,
                longMaxLtvBps: 6000,
                longLiqLtvBps: 8500,
                shortLiqMarginBps: 1500,
                shortAprBps: 1000,
                maxShortBorrowBps: 5000,
                maxLiquidationSlippageBps: 500,
                assetDecimals: dec_,
                feedDecimals: 8,
                usdcIsToken0: usdcIs0,
                active: true,
                shortEnabled: true,
                chainlinkEnabled: true,
                twapEnabled: true
            })
        );

        assets.push(
            AssetCtx({
                token: tok,
                pool: pool,
                feed: feed,
                price18: initPrice18,
                decimals: dec_,
                initialPoolUsdc: poolUsdc
            })
        );
    }

    // -------------------------------------------------------------------------
    // PRNG & Main Simulation Loop
    // -------------------------------------------------------------------------

    function _rand(uint256 mod) internal returns (uint256) {
        prngState = uint256(keccak256(abi.encodePacked(prngState, stats.totalOps)));
        return mod == 0 ? 0 : prngState % mod;
    }

    function _runSequence(uint256 seed, uint256 numOps, bool highVolatility, bool tinyAmounts, bool emitSeries, string memory tag)
        internal
    {
        prngState = seed;
        uint256 logStep = numOps / 20;
        if (logStep == 0) logStep = 1;

        for (uint256 step = 0; step < numOps; ++step) {
            uint256 action = _rand(100);
            _dispatchAction(action, highVolatility, tinyAmounts);

            if (emitSeries && (step % logStep == 0 || step + 1 == numOps)) {
                _logSeriesSample(tag, step);
            }
        }

        // Always perform a full per-trader summation check at end of sequence
        _checkLongAndShortAccounting();
        stats.finalLpPriceWad = _lpPriceWad();
        stats.finalNav = vault.totalAssets();
    }

    function _dispatchAction(uint256 action, bool highVol, bool tinyAmounts) internal {
        // Weighted mix covering all LP, Long, Short, Orders, Time/Price, Aave, Admin flows
        if (action < 8) _actLpDeposit(tinyAmounts);
        else if (action < 12) _actLpMint(tinyAmounts);
        else if (action < 16) _actLpWithdrawOrRedeem();
        else if (action < 22) _actLpRequestRedeem();
        else if (action < 27) _actProcessFifo();
        else if (action < 41) _actOpenLong(tinyAmounts);
        else if (action < 51) _actCloseLong();
        else if (action < 54) _actAddLongMargin();
        else if (action < 57) _actLiquidateLong();
        else if (action < 67) _actOpenShort(tinyAmounts);
        else if (action < 75) _actCloseShort();
        else if (action < 78) _actAddShortMargin();
        else if (action < 81) _actRecallOrLiquidateShort();
        else if (action < 84) _actCreateOrExecuteOrder(tinyAmounts);
        else if (action < 86) _actCancelOrder();
        else if (action < 92) _actWarpAndMovePrice(highVol);
        else if (action < 95) _actRebalanceAaveAndYield();
        else if (action < 97) _actClaimRevenue();
        else if (action < 99) _actAdminRateOrFeeChange();
        else _actForceCloseOrPendingClose();
    }

    // -------------------------------------------------------------------------
    // Action Implementations (with Revert Atomicity + Invariant Verification)
    // -------------------------------------------------------------------------

    function _snap() internal view returns (StateSnapshot memory s) {
        s.totalAssets = vault.totalAssets();
        s.totalSupply = vault.totalSupply();
        s.totalQueuedShares = vault.totalQueuedShares();
        s.queueHead = vault.queueHead();
        s.queueTail = vault.queueTail();
        s.vaultUsdc = usdc.balanceOf(address(vault));
        s.longUsdc = usdc.balanceOf(address(longManager));
        s.shortUsdc = usdc.balanceOf(address(shortManager));
        s.routerUsdc = usdc.balanceOf(address(router));
        s.totalLongDebtShares = longManager.totalLongDebtShares();
        s.longRevenue = longManager.brokexAccruedRevenue();
        s.totalShortCollat = shortManager.totalShortCollateralUsdc();
    }

    function _assertSnapshotUnchanged(StateSnapshot memory a) internal {
        StateSnapshot memory b = _snap();
        bool same = a.totalAssets == b.totalAssets && a.totalSupply == b.totalSupply
            && a.totalQueuedShares == b.totalQueuedShares && a.queueHead == b.queueHead && a.queueTail == b.queueTail
            && a.vaultUsdc == b.vaultUsdc && a.longUsdc == b.longUsdc && a.shortUsdc == b.shortUsdc
            && a.routerUsdc == b.routerUsdc && a.totalLongDebtShares == b.totalLongDebtShares
            && a.longRevenue == b.longRevenue && a.totalShortCollat == b.totalShortCollat;
        if (!same) stats.partialRevertMutations++;
    }

    function _recordSuccess(bool isPureLpOp, uint256 lpPriceBefore, uint256 supplyBefore) internal {
        stats.successOps++;
        stats.totalOps++;

        if (isPureLpOp && supplyBefore >= 1e9 && vault.totalSupply() >= 1e9) {
            uint256 pAfter = _lpPriceWad();
            uint256 drift = pAfter > lpPriceBefore ? pAfter - lpPriceBefore : lpPriceBefore - pAfter;
            if (drift > stats.maxLpFairPriceDriftWad) {
                stats.maxLpFairPriceDriftWad = drift;
            }
        }

        _verifyAllInvariants();
    }

    function _recordRevert(StateSnapshot memory beforeSnap) internal {
        stats.revertOps++;
        stats.totalOps++;
        _assertSnapshotUnchanged(beforeSnap);
    }

    function _actLpDeposit(bool tiny) internal {
        address actor = lps[_rand(lps.length)];
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 2e6) return;
        uint256 maxAmt = tiny ? 100e6 : 25_000e6;
        if (maxAmt > bal) maxAmt = bal;
        uint256 amt = 1e6 + _rand(maxAmt);

        // Pre-accrue so pure LP price check isolates deposit rounding from elapsed time interest
        longManager.accrueLongInterest();
        uint256 pBefore = _lpPriceWad();
        uint256 sBefore = vault.totalSupply();
        StateSnapshot memory snap = _snap();

        vm.prank(actor);
        try vault.deposit(amt, actor) returns (uint256) {
            stats.cntDeposits++;
            _recordSuccess(true, pBefore, sBefore);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actLpMint(bool tiny) internal {
        address actor = lps[_rand(lps.length)];
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 2e6) return;
        uint256 maxUsdc = tiny ? 50e6 : 10_000e6;
        if (maxUsdc > bal) maxUsdc = bal;
        uint256 shares = vault.previewDeposit(1e6 + _rand(maxUsdc));
        if (shares == 0) return;

        longManager.accrueLongInterest();
        uint256 pBefore = _lpPriceWad();
        uint256 sBefore = vault.totalSupply();
        StateSnapshot memory snap = _snap();

        vm.prank(actor);
        try vault.mint(shares, actor) returns (uint256) {
            stats.cntDeposits++;
            _recordSuccess(true, pBefore, sBefore);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actLpWithdrawOrRedeem() internal {
        address actor = lps[_rand(lps.length)];
        uint256 sh = vault.balanceOf(actor);
        if (sh == 0) return;

        longManager.accrueLongInterest();
        uint256 pBefore = _lpPriceWad();
        uint256 sBefore = vault.totalSupply();
        StateSnapshot memory snap = _snap();

        uint256 pct = 1 + _rand(40);
        uint256 qty = (sh * pct) / 100;
        if (qty == 0) qty = sh;

        vm.prank(actor);
        if (_rand(2) == 0) {
            try vault.redeem(qty, actor, actor) returns (uint256) {
                stats.cntWithdrawals++;
                _recordSuccess(true, pBefore, sBefore);
            } catch {
                _recordRevert(snap);
            }
        } else {
            uint256 assetsOut = vault.previewRedeem(qty);
            if (assetsOut == 0) return;
            try vault.withdraw(assetsOut, actor, actor) returns (uint256) {
                stats.cntWithdrawals++;
                _recordSuccess(true, pBefore, sBefore);
            } catch {
                _recordRevert(snap);
            }
        }
    }

    function _actLpRequestRedeem() internal {
        address actor = lps[_rand(lps.length)];
        uint256 sh = vault.balanceOf(actor);
        if (sh == 0) return;
        uint256 qty = (sh * (1 + _rand(50))) / 100;
        if (qty == 0) qty = 1;

        longManager.accrueLongInterest();
        uint256 pBefore = _lpPriceWad();
        uint256 sBefore = vault.totalSupply();
        StateSnapshot memory snap = _snap();

        vm.prank(actor);
        try vault.requestRedeem(qty) returns (uint256) {
            stats.cntFifoOps++;
            _recordSuccess(true, pBefore, sBefore);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actProcessFifo() internal {
        if (vault.totalQueuedShares() == 0) return;
        longManager.accrueLongInterest();
        uint256 pBefore = _lpPriceWad();
        uint256 sBefore = vault.totalSupply();
        StateSnapshot memory snap = _snap();

        uint256 batch = 1 + _rand(10);
        try vault.processWithdrawals(batch) returns (uint256, uint256) {
            stats.cntFifoOps++;
            _recordSuccess(true, pBefore, sBefore);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actOpenLong(bool tiny) internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 5e6) return;
        uint256 cap = tiny ? 30e6 : 5_000e6;
        if (cap > bal) cap = bal;
        uint128 margin = uint128((tiny ? 2e6 : 10e6) + _rand(cap));
        uint16 lev = uint16(10_000 + _rand(10_001));

        StateSnapshot memory snap = _snap();
        vm.prank(actor);
        try router.openLong(asset, margin, lev, 1, uint48(block.timestamp + 1 hours)) returns (uint128) {
            stats.cntLongOpens++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actCloseLong() internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        BrokexTypes.LongPosition memory p = longManager.getPosition(actor, asset);
        uint128 avail = p.shares > p.reservedCloseShares ? p.shares - p.reservedCloseShares : 0;
        if (avail == 0) return;

        uint256 pct = _rand(10) == 0 ? 100 : (1 + _rand(99));
        uint128 qty = uint128((uint256(avail) * pct) / 100);
        if (qty == 0) qty = avail;

        StateSnapshot memory snap = _snap();
        vm.prank(actor);
        try router.closeLong(asset, qty, 1, uint48(block.timestamp + 1 hours)) returns (uint256) {
            stats.cntLongCloses++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actAddLongMargin() internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        BrokexTypes.LongPosition memory p = longManager.getPosition(actor, asset);
        if (p.shares == 0 || p.debtShares == 0) return;
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 5e6) return;
        uint128 amt = uint128(1e6 + _rand(bal > 500e6 ? 500e6 : bal));

        StateSnapshot memory snap = _snap();
        vm.prank(actor);
        try router.addLongMargin(asset, amt) {
            stats.cntLongMarginAdds++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actLiquidateLong() internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        BrokexTypes.LongPosition memory p = longManager.getPosition(actor, asset);
        if (p.shares == 0) return;

        uint128 qty = _rand(2) == 0 ? 0 : uint128(1 + _rand(p.shares));
        StateSnapshot memory snap = _snap();
        vm.prank(keeper);
        try longManager.liquidateLong(asset, actor, qty, 1, uint48(block.timestamp + 1 hours)) {
            stats.cntLongLiqs++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actOpenShort(bool tiny) internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 5e6) return;
        uint256 cap = tiny ? 20e6 : 2_500e6;
        if (cap > bal) cap = bal;
        uint128 margin = uint128((tiny ? 2e6 : 10e6) + _rand(cap));
        uint16 lev = uint16(10_000 + _rand(10_001));

        StateSnapshot memory snap = _snap();
        vm.prank(actor);
        try router.openShort(asset, margin, lev, type(uint128).max, uint48(block.timestamp + 1 hours)) returns (uint128) {
            stats.cntShortOpens++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actCloseShort() internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        BrokexTypes.ShortPosition memory p = shortManager.getPosition(actor, asset);
        uint128 avail = p.sharesOwed > p.reservedCloseShares ? p.sharesOwed - p.reservedCloseShares : 0;
        if (avail == 0) return;

        uint256 pct = _rand(10) == 0 ? 100 : (1 + _rand(99));
        uint128 qty = uint128((uint256(avail) * pct) / 100);
        if (qty == 0) qty = avail;

        StateSnapshot memory snap = _snap();
        vm.prank(actor);
        try router.closeShort(asset, qty, type(uint128).max, uint48(block.timestamp + 1 hours)) returns (uint256) {
            stats.cntShortCloses++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actAddShortMargin() internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        BrokexTypes.ShortPosition memory p = shortManager.getPosition(actor, asset);
        if (p.sharesOwed == 0) return;
        uint256 bal = usdc.balanceOf(actor);
        if (bal < 5e6) return;
        uint128 amt = uint128(1e6 + _rand(bal > 500e6 ? 500e6 : bal));

        StateSnapshot memory snap = _snap();
        vm.prank(actor);
        try router.addShortMargin(asset, amt) {
            stats.cntShortMarginAdds++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actRecallOrLiquidateShort() internal {
        address actor = traders[_rand(traders.length)];
        uint256 idx = _rand(assets.length);
        address asset = address(assets[idx].token);
        BrokexTypes.ShortPosition memory p = shortManager.getPosition(actor, asset);
        if (p.sharesOwed == 0) return;

        StateSnapshot memory snap = _snap();
        if (_rand(2) == 0) {
            uint128 qty = _rand(2) == 0 ? 0 : uint128(1 + _rand(p.sharesOwed));
            vm.prank(keeper);
            try shortManager.liquidateShort(asset, actor, qty, 0, uint48(block.timestamp + 1 hours)) {
                stats.cntShortLiqs++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        } else {
            uint256 def = longManager.recallDeficit(asset);
            if (def == 0) return;
            uint128 qty = uint128(def > p.sharesOwed ? p.sharesOwed : def);
            vm.prank(keeper);
            try longManager.recallShort(asset, actor, qty, 0, uint48(block.timestamp + 1 hours)) returns (uint128) {
                stats.cntShortRecalls++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        }
    }

    function _actCreateOrExecuteOrder(bool tiny) internal {
        if (openOrderIds.length > 0 && _rand(2) == 0) {
            _tryExecuteRandomOrder();
            return;
        }
        _tryCreateRandomOrder(tiny);
    }

    function _tryExecuteRandomOrder() internal {
        uint256 oid = openOrderIds[_rand(openOrderIds.length)];
        (bool isActive, uint128 slip) = _orderExecMeta(oid);
        if (!isActive) return;
        StateSnapshot memory snap = _snap();
        vm.prank(keeper);
        try router.executeOrder(oid, slip, uint48(block.timestamp + 1 hours)) {
            stats.cntOrderOps++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _orderExecMeta(uint256 oid) internal view returns (bool active, uint128 slip) {
        BrokexTypes.OrderType oType;
        (,, oType,,,,,,, active) = router.orders(oid);
        bool isShort = oType == BrokexTypes.OrderType.LIMIT_OPEN_SHORT
            || oType == BrokexTypes.OrderType.LIMIT_CLOSE_SHORT || oType == BrokexTypes.OrderType.STOP_LOSS_SHORT
            || oType == BrokexTypes.OrderType.TAKE_PROFIT_SHORT;
        slip = isShort ? type(uint128).max : 1;
    }

    function _tryCreateRandomOrder(bool tiny) internal {
        address actor = traders[_rand(traders.length)];
        uint256 aIdx = _rand(assets.length);
        address asset = address(assets[aIdx].token);
        BrokexTypes.OrderType ot = BrokexTypes.OrderType(uint8(_rand(8)));
        uint128 trig = uint128((assets[aIdx].price18 * (90 + _rand(21))) / 100);

        if (ot == BrokexTypes.OrderType.LIMIT_OPEN_LONG || ot == BrokexTypes.OrderType.LIMIT_OPEN_SHORT) {
            uint256 bal = usdc.balanceOf(actor);
            if (bal < 5e6) return;
            uint128 amt = uint128((tiny ? 2e6 : 10e6) + _rand(bal > 300e6 ? 300e6 : bal));
            uint16 lev = uint16(10_000 + _rand(10_001));
            StateSnapshot memory snap2 = _snap();
            vm.prank(actor);
            try router.createLimitOpenOrder(
                asset, ot == BrokexTypes.OrderType.LIMIT_OPEN_LONG, amt, lev, trig, uint48(block.timestamp + 7 days)
            ) returns (uint256 oid) {
                openOrderIds.push(oid);
                stats.cntOrderOps++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap2);
            }
            return;
        }

        uint128 closeAmt;
        if (
            ot == BrokexTypes.OrderType.LIMIT_CLOSE_LONG || ot == BrokexTypes.OrderType.STOP_LOSS_LONG
                || ot == BrokexTypes.OrderType.TAKE_PROFIT_LONG
        ) {
            BrokexTypes.LongPosition memory lpPos = longManager.getPosition(actor, asset);
            uint128 avail = lpPos.shares > lpPos.reservedCloseShares ? lpPos.shares - lpPos.reservedCloseShares : 0;
            if (avail == 0) return;
            closeAmt = uint128(1 + _rand(avail));
        } else {
            BrokexTypes.ShortPosition memory spPos = shortManager.getPosition(actor, asset);
            uint128 avail = spPos.sharesOwed > spPos.reservedCloseShares
                ? spPos.sharesOwed - spPos.reservedCloseShares
                : 0;
            if (avail == 0) return;
            closeAmt = uint128(1 + _rand(avail));
        }

        StateSnapshot memory snap3 = _snap();
        vm.prank(actor);
        try router.createCloseOrder(asset, ot, closeAmt, trig, 300, uint48(block.timestamp + 7 days)) returns (uint256 oid)
        {
            openOrderIds.push(oid);
            stats.cntOrderOps++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap3);
        }
    }

    function _actCancelOrder() internal {
        if (openOrderIds.length == 0) return;
        uint256 pos = _rand(openOrderIds.length);
        uint256 oid = openOrderIds[pos];
        (address oTrader,,,,,,,,, bool active) = router.orders(oid);
        if (!active) return;

        StateSnapshot memory snap = _snap();
        vm.prank(oTrader);
        try router.cancelOrder(oid) {
            stats.cntOrderOps++;
            _recordSuccess(false, 0, 0);
        } catch {
            _recordRevert(snap);
        }
    }

    function _actWarpAndMovePrice(bool highVol) internal {
        uint256 dt = 60 + _rand(3 days);
        vm.warp(block.timestamp + dt);

        for (uint256 i = 0; i < assets.length; ++i) {
            uint256 cur = assets[i].price18;
            uint256 pct = highVol ? (70 + _rand(66)) : (92 + _rand(17)); // highVol: -30%..+35%, normal: -8%..+8%
            uint256 nextP = (cur * pct) / 100;
            if (nextP < 10e18) nextP = 10e18;
            if (nextP > 2000e18) nextP = 2000e18;
            assets[i].price18 = nextP;
            assets[i].pool.setPrice18(nextP);
            assets[i].feed.setPrice(int256(nextP / 1e10));
        }
        stats.cntTimeWarps++;
        stats.successOps++;
        stats.totalOps++;
        _verifyAllInvariants();
    }

    function _actRebalanceAaveAndYield() internal {
        StateSnapshot memory snap = _snap();
        if (_rand(3) == 0 && registry.globalAaveEnabled()) {
            uint256 supplied = aaveHub.totalSuppliedAssets();
            if (supplied > 100e6) {
                uint256 y = 1 + _rand(supplied / 500 + 1); // up to 0.2% simulated Aave yield
                usdc.mint(address(aaveHub), y);
                aaveHub.simulateYield(y);
                stats.aaveYieldInjected += y;
            }
        }

        if (_rand(2) == 0) {
            try vault.rebalanceAave() {
                stats.cntAaveOps++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        } else {
            try shortManager.rebalanceAave() {
                stats.cntAaveOps++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        }
    }

    function _actClaimRevenue() internal {
        StateSnapshot memory snap = _snap();
        vm.prank(owner);
        if (_rand(2) == 0) {
            try longManager.claimRevenue() {
                stats.cntRevenueClaims++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        } else {
            try shortManager.claimRevenue() {
                stats.cntRevenueClaims++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        }
    }

    function _actAdminRateOrFeeChange() internal {
        StateSnapshot memory snap = _snap();
        vm.startPrank(owner);
        uint256 choice = _rand(3);
        if (choice == 0) {
            uint16 minA = uint16(100 + _rand(300));
            uint16 optA = uint16(minA + 200 + _rand(800));
            uint16 maxA = uint16(optA + 500 + _rand(3000));
            try registry.setLongRateConfig(
                BrokexTypes.LongRateConfig({
                    minAprBps: minA,
                    optimalAprBps: optA,
                    maxAprBps: maxA,
                    optimalUtilizationBps: 8000
                })
            ) {
                vm.stopPrank();
                stats.cntAdminChanges++;
                _recordSuccess(false, 0, 0);
                return;
            } catch {
                vm.stopPrank();
                _recordRevert(snap);
                return;
            }
        } else if (choice == 1) {
            address a = address(assets[_rand(assets.length)].token);
            uint16 newApr = uint16(200 + _rand(2000));
            try registry.setAssetShortApr(a, newApr) {
                vm.stopPrank();
                stats.cntAdminChanges++;
                _recordSuccess(false, 0, 0);
                return;
            } catch {
                vm.stopPrank();
                _recordRevert(snap);
                return;
            }
        } else {
            uint16 f = uint16(5 + _rand(45));
            try registry.setFeeConfig(
                BrokexTypes.FeeConfig({
                    longOpenFeeBps: f,
                    longCloseFeeBps: f,
                    longOpenBrokexShareBps: 5000,
                    longCloseBrokexShareBps: 5000,
                    shortOpenFeeBps: f,
                    shortCloseFeeBps: f
                })
            ) {
                vm.stopPrank();
                stats.cntAdminChanges++;
                _recordSuccess(false, 0, 0);
                return;
            } catch {
                vm.stopPrank();
                _recordRevert(snap);
                return;
            }
        }
    }

    function _actForceCloseOrPendingClose() internal {
        address actor = traders[_rand(traders.length)];
        address asset = address(assets[_rand(assets.length)].token);
        StateSnapshot memory snap = _snap();

        if (_rand(3) == 0) {
            BrokexTypes.LongPosition memory lpPos = longManager.getPosition(actor, asset);
            if (lpPos.shares == 0) return;
            uint128 qty = uint128(1 + _rand(lpPos.shares));
            vm.prank(operator);
            try longManager.forceCloseLong(asset, actor, qty, 1, uint48(block.timestamp + 1 hours)) {
                stats.cntForceAndPendingCloses++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        } else if (_rand(2) == 0) {
            BrokexTypes.ShortPosition memory spPos = shortManager.getPosition(actor, asset);
            if (spPos.sharesOwed == 0) return;
            uint128 qty = uint128(1 + _rand(spPos.sharesOwed));
            vm.prank(operator);
            try shortManager.forceCloseShort(asset, actor, qty, type(uint128).max, uint48(block.timestamp + 1 hours)) {
                stats.cntForceAndPendingCloses++;
                _recordSuccess(false, 0, 0);
            } catch {
                _recordRevert(snap);
            }
        } else {
            (uint128 plcShares,, uint48 plcDeadline) = longManager.pendingCloses(actor, asset);
            if (plcShares > 0) {
                if (block.timestamp > plcDeadline) {
                    vm.prank(keeper);
                    try longManager.expirePendingLongClose(asset, actor) {
                        stats.cntForceAndPendingCloses++;
                        _recordSuccess(false, 0, 0);
                    } catch {
                        _recordRevert(snap);
                    }
                } else {
                    vm.prank(keeper);
                    try longManager.executePendingLongClose(asset, actor, uint48(block.timestamp + 1 hours)) {
                        stats.cntForceAndPendingCloses++;
                        _recordSuccess(false, 0, 0);
                    } catch {
                        _recordRevert(snap);
                    }
                }
            }
        }
    }

    // -------------------------------------------------------------------------
    // Independent Accounting Model & Invariants (Categories A - F)
    // -------------------------------------------------------------------------

    function _verifyAllInvariants() internal {
        _checkAssetSyncAndGlobalUsdc();
        // Run full O(traders * assets) summation every 10 ops (or every op when traders <= 10) to avoid 32MB EVM memory cap
        if (traders.length <= 10 || stats.successOps % 10 == 0) {
            _checkLongAndShortAccounting();
        }
        _checkNavAndLpProtection();
    }

    function _flagViolation(uint256 code) internal {
        stats.invariantViolations++;
        if (stats.firstViolationCode == 0) {
            stats.firstViolationCode = code;
            console2.log("FIRST_VIOLATION_CODE:", code, "at op:", stats.totalOps);
        }
    }

    function _expectedRouterEscrowUsdc() internal view returns (uint256 esc) {
        for (uint256 i = 0; i < openOrderIds.length; ++i) {
            (,, BrokexTypes.OrderType ot,,,,, uint128 amt,, bool active) = router.orders(openOrderIds[i]);
            if (
                active
                    && (ot == BrokexTypes.OrderType.LIMIT_OPEN_LONG || ot == BrokexTypes.OrderType.LIMIT_OPEN_SHORT)
            ) {
                esc += amt;
            }
        }
    }

    function _checkAssetSyncAndGlobalUsdc() internal {
        if (usdc.balanceOf(address(router)) != _expectedRouterEscrowUsdc()) _flagViolation(1);
        if (usdc.balanceOf(address(longManager)) != longManager.brokexAccruedRevenue()) {
            _flagViolation(2);
        }

        uint256 smTotal = usdc.balanceOf(address(shortManager)) + shortManager.aaveSuppliedAssets();
        uint256 smExpected = shortManager.totalShortCollateralUsdc() + shortManager.claimableBrokexRevenue();
        uint256 smGap = smTotal > smExpected ? smTotal - smExpected : smExpected - smTotal;
        if (smGap > stats.maxPhysicalVsAccGap) stats.maxPhysicalVsAccGap = smGap;
        if (smGap == 1 && registry.globalAaveEnabled()) {
            stats.aave1WeiRoundings++;
        } else if (smGap > 0) {
            _flagViolation(3);
        }

        for (uint256 i = 0; i < assets.length; ++i) {
            AssetCtx storage a = assets[i];
            address tok = address(a.token);
            if (a.token.balanceOf(address(router)) != 0) _flagViolation(4);

            uint256 lmBal = a.token.balanceOf(address(longManager));
            uint256 expectedLm = longManager.totalLongShares(tok) - longManager.totalBorrowedShares(tok);
            uint256 gap = lmBal > expectedLm ? lmBal - expectedLm : expectedLm - lmBal;
            if (gap > stats.maxPhysicalVsAccGap) stats.maxPhysicalVsAccGap = gap;
            if (gap > 0) _flagViolation(5);
        }

        _checkGlobalUsdcConservation();
    }

    function _checkGlobalUsdcConservation() internal {
        uint256 totalSystemUsdc = usdc.balanceOf(address(vault)) + usdc.balanceOf(address(longManager))
            + usdc.balanceOf(address(shortManager)) + usdc.balanceOf(address(router)) + usdc.balanceOf(treasury)
            + vault.aaveSuppliedAssets() + shortManager.aaveSuppliedAssets();

        for (uint256 i = 0; i < lps.length; ++i) totalSystemUsdc += usdc.balanceOf(lps[i]);
        for (uint256 i = 0; i < traders.length; ++i) totalSystemUsdc += usdc.balanceOf(traders[i]);

        uint256 poolNow = 0;
        uint256 poolInit = 0;
        for (uint256 i = 0; i < assets.length; ++i) {
            poolNow += usdc.balanceOf(address(assets[i].pool));
            poolInit += assets[i].initialPoolUsdc;
        }
        totalSystemUsdc += poolNow;
        uint256 expectedSystemUsdc = initialMintedUsdc + stats.aaveYieldInjected + poolInit;
        uint256 sysGap =
            totalSystemUsdc > expectedSystemUsdc ? totalSystemUsdc - expectedSystemUsdc : expectedSystemUsdc - totalSystemUsdc;
        if (sysGap > stats.maxPhysicalVsAccGap) stats.maxPhysicalVsAccGap = sysGap;
        if (sysGap > 20) stats.invariantViolations++;
    }

    struct AssetSums {
        uint256 shares;
        uint256 debtShares;
        uint256 shortShares;
        uint256 shortCollat;
    }

    function _checkLongAndShortAccounting() internal {
        uint256 sumTotalDebtShares = 0;
        uint256 sumTotalShortCollat = 0;
        uint256 sumIndivLongDebtUsdc = 0;
        uint256 idx = longManager.previewLongDebtIndex();

        for (uint256 aIdx = 0; aIdx < assets.length; ++aIdx) {
            address a = address(assets[aIdx].token);
            AssetSums memory s;

            for (uint256 t = 0; t < traders.length; ++t) {
                BrokexTypes.LongPosition memory lpPos = longManager.getPosition(traders[t], a);
                if (lpPos.reservedCloseShares > lpPos.shares) _flagViolation(9);
                s.shares += lpPos.shares;
                s.debtShares += lpPos.debtShares;
                if (lpPos.debtShares > 0) {
                    sumIndivLongDebtUsdc += Math.mulDiv(lpPos.debtShares, idx, RAY, Math.Rounding.Ceil);
                }

                BrokexTypes.ShortPosition memory spPos = shortManager.getPosition(traders[t], a);
                if (spPos.reservedCloseShares > spPos.sharesOwed) _flagViolation(9);
                s.shortShares += spPos.sharesOwed;
                s.shortCollat += spPos.collateralUsdc;
            }

            if (s.shares != longManager.totalLongShares(a)) _flagViolation(10);
            if (s.shortShares != shortManager.totalAssetShortShares(a)) _flagViolation(13);
            if (s.shortShares != longManager.totalBorrowedShares(a)) _flagViolation(14);
            if (s.shortCollat != shortManager.totalAssetShortCollateral(a)) _flagViolation(15);

            sumTotalDebtShares += s.debtShares;
            sumTotalShortCollat += s.shortCollat;
        }

        if (sumTotalDebtShares != longManager.totalLongDebtShares()) _flagViolation(17);
        if (sumTotalShortCollat != shortManager.totalShortCollateralUsdc()) _flagViolation(19);

        uint256 globalLongDebtUsdc = longManager.totalLongDebtUsdc();
        uint256 debtGap = sumIndivLongDebtUsdc > globalLongDebtUsdc
            ? sumIndivLongDebtUsdc - globalLongDebtUsdc
            : globalLongDebtUsdc - sumIndivLongDebtUsdc;
        if (debtGap > stats.maxIndivVsGlobalDebtGap) stats.maxIndivVsGlobalDebtGap = debtGap;
    }

    function _checkNavAndLpProtection() internal {
        // Authoritative provision-free NAV: Idle USDC (excl. unclaimed) + Aave Supplied + Outstanding Long Debt
        uint256 indepIdle = usdc.balanceOf(address(vault)) - vault.totalUnclaimedUsdc();
        uint256 indepAave = aaveSpoke.getUserSuppliedAssets(7, address(vault));
        uint256 debtShares = longManager.totalLongDebtShares();
        uint256 idx = longManager.previewLongDebtIndex();
        uint256 indepDebt = debtShares == 0 ? 0 : Math.mulDiv(debtShares, idx, RAY, Math.Rounding.Floor);
        uint256 indepNav = indepIdle + indepAave + indepDebt;

        uint256 contractNav = vault.totalAssets();
        uint256 navGap = indepNav > contractNav ? indepNav - contractNav : contractNav - indepNav;
        if (navGap > stats.maxNavGap) stats.maxNavGap = navGap;
        if (navGap > 0) stats.invariantViolations++;

        // FIFO queue integrity
        uint256 qHead = vault.queueHead();
        uint256 qTail = vault.queueTail();
        uint256 sumQueued = 0;
        for (uint256 i = qHead; i < qTail; ++i) {
            (, uint128 shRem,) = vault.withdrawalQueue(i);
            sumQueued += shRem;
        }
        if (sumQueued != vault.totalQueuedShares()) stats.invariantViolations++;

        // LP Price tracking
        uint256 p = _lpPriceWad();
        if (p < stats.minLpPriceWad) stats.minLpPriceWad = p;
        if (p > stats.maxLpPriceWad) stats.maxLpPriceWad = p;
    }

    function _lpPriceWad() internal view returns (uint256) {
        uint256 sup = vault.totalSupply();
        if (sup == 0) return 1e18;
        return vault.convertToAssets(1e9) * 1e12; // 1.0 brkUSDC (1e9) -> 6 dec USDC -> 1e18 WAD
    }

    function _logSeriesSample(string memory tag, uint256 step) internal view {
        string memory s1 = string.concat("SERIES|", tag, "|", vm.toString(step), "|", vm.toString(_lpPriceWad()));
        string memory s2 = string.concat(
            "|",
            vm.toString(vault.totalAssets()),
            "|",
            vm.toString(longManager.totalLongDebtUsdc()),
            "|",
            vm.toString(shortManager.totalShortCollateralUsdc())
        );
        string memory s3 = string.concat("|", vm.toString(vault.vaultGrossAssetsWithoutLongDebt()));
        console2.log(string.concat(s1, s2, s3));
    }

    function _logCampaignSummary(string memory tag, uint256 initCap, uint256 seed) internal view {
        string memory a = string.concat("CAMPAIGN|", tag, "|seed=", vm.toString(seed), "|initCap=", vm.toString(initCap));
        string memory b = string.concat(
            "|finalNav=",
            vm.toString(stats.finalNav),
            "|totalOps=",
            vm.toString(stats.totalOps),
            "|ok=",
            vm.toString(stats.successOps)
        );
        string memory c = string.concat(
            "|rev=",
            vm.toString(stats.revertOps),
            "|initLP=",
            vm.toString(stats.initialLpPriceWad),
            "|finalLP=",
            vm.toString(stats.finalLpPriceWad)
        );
        string memory d = string.concat(
            "|minLP=",
            vm.toString(stats.minLpPriceWad),
            "|maxLP=",
            vm.toString(stats.maxLpPriceWad),
            "|maxNavGap=",
            vm.toString(stats.maxNavGap)
        );
        string memory e = string.concat(
            "|maxDebtGap=",
            vm.toString(stats.maxIndivVsGlobalDebtGap),
            "|maxPhysGap=",
            vm.toString(stats.maxPhysicalVsAccGap),
            "|maxLpDrift=",
            vm.toString(stats.maxLpFairPriceDriftWad)
        );
        string memory f = string.concat(
            "|viol=",
            vm.toString(stats.invariantViolations),
            "|partRev=",
            vm.toString(stats.partialRevertMutations),
            "|aave1Wei=",
            vm.toString(stats.aave1WeiRoundings)
        );
        console2.log(string.concat(a, b, c, d, e, f));
        string memory g1 = string.concat(
            "COUNTS|",
            tag,
            "|dep=",
            vm.toString(stats.cntDeposits),
            "|wd=",
            vm.toString(stats.cntWithdrawals)
        );
        string memory g2 = string.concat(
            "|fifo=",
            vm.toString(stats.cntFifoOps),
            "|lOpen=",
            vm.toString(stats.cntLongOpens),
            "|lClose=",
            vm.toString(stats.cntLongCloses)
        );
        string memory g3 = string.concat(
            "|lLiq=",
            vm.toString(stats.cntLongLiqs),
            "|sOpen=",
            vm.toString(stats.cntShortOpens),
            "|sClose=",
            vm.toString(stats.cntShortCloses)
        );
        string memory g4 = string.concat(
            "|sRec=",
            vm.toString(stats.cntShortRecalls),
            "|sLiq=",
            vm.toString(stats.cntShortLiqs),
            "|aave=",
            vm.toString(stats.cntAaveOps)
        );
        console2.log(string.concat(g1, g2, g3, g4));
        string memory h1 = string.concat(
            "COUNTS2|",
            tag,
            "|lMargin=",
            vm.toString(stats.cntLongMarginAdds),
            "|sMargin=",
            vm.toString(stats.cntShortMarginAdds)
        );
        string memory h2 = string.concat(
            "|orders=",
            vm.toString(stats.cntOrderOps),
            "|warps=",
            vm.toString(stats.cntTimeWarps),
            "|revClaim=",
            vm.toString(stats.cntRevenueClaims)
        );
        string memory h3 = string.concat(
            "|admin=",
            vm.toString(stats.cntAdminChanges),
            "|forcePend=",
            vm.toString(stats.cntForceAndPendingCloses)
        );
        console2.log(string.concat(h1, h2, h3));
    }
}
