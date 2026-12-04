// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Test.sol";
import {SimEngine} from "./sim/SimEngine.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @title BrokexAccountingStressTest
/// @notice Massive post-optimization accounting stress suite:
///         - 100,000 incremental interest accruals vs single 1-year jump
///         - 10,000 ERC-4626 rounding arbitrage cycles (tiny $0.01 & large $50k)
///         - 100-request FIFO queue with partial fulfillment + USDC blacklist fallback
///         - 1,000 repeated partial closes & tiny margin additions
///         - Max 32 registered assets O(1) NAV verification & multi-asset liquidations
///         - 20 large-scale randomized campaigns (24 traders, 10 LPs, 4,000 steps each)
contract BrokexAccountingStressTest is SimEngine {
    // =========================================================================
    // Edge Case 1: 100,000 Incremental Interest Accruals vs Single Equivalent Jump
    // =========================================================================
    function test_Edge_01_100k_InterestAccrual_IncrementalVsSingleJump() public {
        // Snapshot 1: Run 100,000 small 315-second intervals (= 31,500,000s ~ 364.58 days)
        _initProtocol(100_000e6, 2, 2, false);
        vm.prank(traders[0]);
        router.openLong(address(assets[0].token), 25_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));

        uint256 snapId = vm.snapshotState();
        uint256 startTs = block.timestamp;
        uint256 totalDt = 100_000 * 315; // 31,500,000 seconds (~1 year)

        // Single equivalent jump
        vm.warp(startTs + totalDt);
        uint256 singleJumpIndex = longManager.accrueLongInterest();
        uint256 singleJumpDebt = longManager.totalLongDebtUsdc();
        uint256 singleJumpNav = vault.totalAssets();

        // Revert to exact same starting state and accrue 100,000 times (315s each)
        vm.revertToState(snapId);
        uint256 ts = startTs;
        for (uint256 i = 0; i < 100_000; ++i) {
            ts += 315;
            vm.warp(ts);
            longManager.accrueLongInterest();
        }
        uint256 incrIndex = longManager.longDebtIndex();
        uint256 incrDebt = longManager.totalLongDebtUsdc();
        uint256 incrNav = vault.totalAssets();

        // Compounding (100,000 steps) vs simple linear (1 jump):
        // With e^(r) - (1 + r) compounding on ~5% APR (~0.125% difference), incrIndex >= singleJumpIndex
        // Verify no overflow, no truncation-to-zero, and exact NAV consistency
        assertGe(incrIndex, singleJumpIndex, "100k incremental compounding should be >= single linear jump");
        uint256 expectedNav = usdc.balanceOf(address(vault)) + incrDebt;
        assertEq(incrNav, expectedNav, "NAV mismatch after 100k accruals");

        console2.log("EDGE01_SINGLE_JUMP_INDEX:", singleJumpIndex);
        console2.log("EDGE01_100K_INCR_INDEX:", incrIndex);
        console2.log("EDGE01_SINGLE_JUMP_DEBT:", singleJumpDebt);
        console2.log("EDGE01_100K_INCR_DEBT:", incrDebt);
        console2.log("EDGE01_SINGLE_JUMP_NAV:", singleJumpNav);
        console2.log("EDGE01_100K_INCR_NAV:", incrNav);
    }

    // =========================================================================
    // Edge Case 2: 10,000 ERC-4626 Rounding Arbitrage Cycles ($0.01 & $50,000)
    // =========================================================================
    function test_Edge_02_10k_Erc4626_RoundingArbitrage_TinyAndLarge() public {
        _initProtocol(100_000e6, 3, 2, false);
        address arb = lps[1];
        uint256 startBal = usdc.balanceOf(arb);

        // Seed some long debt + interest so share price is non-integer (e.g. 1.0037...)
        vm.prank(traders[0]);
        router.openLong(address(assets[0].token), 20_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 19 days);
        longManager.accrueLongInterest();

        uint256 navBefore = vault.totalAssets();
        vm.startPrank(arb);
        for (uint256 i = 0; i < 10_000; ++i) {
            uint256 amt = (i % 2 == 0) ? 10_000 : (1_000e6 + (i % 50) * 1_000e6); // $0.01 or $1k..$50k
            uint256 sh = vault.deposit(amt, arb);
            if (sh > 0) {
                vault.redeem(sh, arb, arb);
            }
        }
        vm.stopPrank();

        uint256 endBal = usdc.balanceOf(arb);
        assertLe(endBal, startBal, "VULN: Rounding arbitrage extracted free USDC!");
        assertGe(vault.totalAssets(), navBefore, "VULN: Vault NAV drained by deposit/redeem cycles!");
        console2.log("EDGE02_10K_CYCLES_ARB_NET_LOSS_WEI:", startBal - endBal);
    }

    // =========================================================================
    // Edge Case 3: 100 Simultaneous FIFO Requests + Partial Fills + Blacklist Fallback
    // =========================================================================
    function test_Edge_03_Fifo100Requests_PartialFills_AndBlacklistFallback() public {
        _initProtocol(50_000e6, 10, 4, true);

        // Lock 40,000 USDC in longs so only ~10,000 USDC is immediately liquid
        vm.prank(traders[0]);
        router.openLong(address(assets[0].token), 40_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));

        // Queue 100 simultaneous FIFO requests from lp0
        uint256 lp0Sh = vault.balanceOf(lps[0]);
        uint256 perReq = lp0Sh / 100;
        vm.startPrank(lps[0]);
        for (uint256 i = 0; i < 100; ++i) {
            vault.requestRedeem(perReq);
        }
        vm.stopPrank();

        assertEq(vault.queueTail() - vault.queueHead(), 100);

        // Partial FIFO processing with only ~10k idle USDC
        (uint256 p1, uint256 paid1) = vault.processWithdrawals(50);
        assertGt(p1, 0);
        assertGt(paid1, 0);
        assertGt(vault.totalQueuedShares(), 0);

        // Close the long to restore full liquidity and clear remaining queue in bounded batches
        BrokexTypes.LongPosition memory lpPos = longManager.getPosition(traders[0], address(assets[0].token));
        vm.prank(traders[0]);
        router.closeLong(address(assets[0].token), lpPos.shares, 1, uint48(block.timestamp + 1 hours));

        // Blacklist lps[0] halfway through to verify USDC transfer failure -> claimableUsdc fallback
        usdc.setBlacklisted(lps[0], true);

        uint256 totalProcessed = p1;
        uint256 totalPaid = paid1;
        for (uint256 b = 0; b < 5 && vault.totalQueuedShares() > 0; ++b) {
            (uint256 c, uint256 amt) = vault.processWithdrawals(50);
            totalProcessed += c;
            totalPaid += amt;
        }

        assertEq(vault.totalQueuedShares(), 0, "All 100 FIFO requests must be cleared");
        assertEq(vault.queueHead(), vault.queueTail());
        assertGe(totalProcessed, 100);
        assertGt(vault.claimableUsdc(lps[0]), 0, "Blacklisted LP must be credited in claimableUsdc");
        assertEq(vault.totalUnclaimedUsdc(), vault.claimableUsdc(lps[0]));
        // Unblacklist and pull-claim
        usdc.setBlacklisted(lps[0], false);
        vm.prank(lps[0]);
        vault.claimWithdrawal();
        assertEq(vault.totalUnclaimedUsdc(), 0);
        assertEq(vault.claimableUsdc(lps[0]), 0);
        console2.log("EDGE03_100_FIFO_TOTAL_PAID_USDC:", totalPaid);
    }

    // =========================================================================
    // Edge Case 4: 1,000 Repeated Partial Closes & Tiny Margin Additions
    // =========================================================================
    function test_Edge_04_1000_RepeatedPartialCloses_AndTinyMargins() public {
        _initProtocol(100_000e6, 2, 2, false);
        address t = traders[0];
        address a = address(assets[0].token);

        vm.prank(t);
        uint128 totalSh = router.openLong(a, 10_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        uint128 chunk = totalSh / 1000;

        for (uint256 i = 0; i < 999; ++i) {
            vm.prank(t);
            router.closeLong(a, chunk, 1, uint48(block.timestamp + 1 hours));
            if (i % 10 == 0) {
                vm.prank(t);
                router.addLongMargin(a, 10_000); // $0.01 tiny margin add
            }
        }

        // Close final remainder
        uint128 rem = longManager.getPosition(t, a).shares;
        assertGt(rem, 0);
        vm.prank(t);
        router.closeLong(a, rem, 1, uint48(block.timestamp + 1 hours));

        assertEq(longManager.getPosition(t, a).shares, 0);
        assertEq(longManager.getPosition(t, a).debtShares, 0);
        assertEq(longManager.totalLongDebtShares(), 0);
        assertEq(longManager.totalLongShares(a), 0);
        assertEq(assets[0].token.balanceOf(address(longManager)), 0);
        assertEq(vault.totalAssets(), usdc.balanceOf(address(vault)));
    }

    // =========================================================================
    // Edge Case 5: Max 32 Registered Assets — O(1) NAV Gas & Multi-Asset Liquidations
    // =========================================================================
    function test_Edge_05_Max32Assets_NavO1_AndMultiAssetLiquidations() public {
        _initProtocol(200_000e6, 2, 4, true);

        // Register 29 additional assets to reach exact MAX_ASSETS = 32
        for (uint256 i = 3; i < 32; ++i) {
            _addAsset("Stock", string.concat("STK", vm.toString(i)), 8, (100 + i * 5) * 1e18);
        }
        assertEq(registry.getActiveAssets().length, 32);

        // Open leveraged longs across 5 different assets
        for (uint256 i = 0; i < 5; ++i) {
            vm.prank(traders[i % 4]);
            router.openLong(address(assets[i].token), 2_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));
        }

        // Measure totalAssets() gas with 32 active assets — MUST be O(1) (< 25k gas!)
        uint256 g0 = gasleft();
        uint256 nav = vault.totalAssets();
        uint256 navGas = g0 - gasleft();
        assertGt(nav, 0);
        assertLt(navGas, 25_000, "totalAssets() must remain O(1) even with 32 registered assets!");

        // Crash 3 assets and liquidate in reverse order
        for (uint256 i = 0; i < 3; ++i) {
            uint256 pCrash = assets[i].price18 / 2;
            assets[i].price18 = pCrash;
            assets[i].pool.setPrice18(pCrash);
            assets[i].feed.setPrice(int256(pCrash / 1e10));
        }
        for (uint256 i = 3; i > 0; --i) {
            uint256 idx = i - 1;
            vm.prank(keeper);
            longManager.liquidateLong(address(assets[idx].token), traders[idx % 4], 0, 1, uint48(block.timestamp + 1 hours));
        }

        _checkNavAndLpProtection();
        assertEq(stats.maxNavGap, 0);
        console2.log("EDGE05_32_ASSETS_NAV_GAS:", navGas);
    }

    // =========================================================================
    // 20 Large-Scale Multi-Trader Campaigns (24 Traders, 10 LPs, 3 Assets, 4,000 Steps Each)
    // =========================================================================
    function _runLargeCampaign(string memory tag, uint256 initCap, uint256 seed, bool highVol, bool tiny) internal {
        _initProtocol(initCap, 10, 24, true);
        _runSequence(seed, 4000, highVol, tiny, false, tag);
        _logCampaignSummary(tag, initCap, seed);
        assertEq(stats.invariantViolations, 0, "Invariant violation detected");
        assertEq(stats.partialRevertMutations, 0, "Partial state mutation after revert");
        assertEq(stats.maxNavGap, 0, "NAV mismatch vs independent model");
    }

    function test_Stress_24Traders_01() public { _runLargeCampaign("STRESS_24T_50", 50e6, 20001, false, true); }
    function test_Stress_24Traders_02() public { _runLargeCampaign("STRESS_24T_50", 50e6, 20002, true, true); }
    function test_Stress_24Traders_03() public { _runLargeCampaign("STRESS_24T_100", 100e6, 20003, false, true); }
    function test_Stress_24Traders_04() public { _runLargeCampaign("STRESS_24T_100", 100e6, 20004, true, true); }
    function test_Stress_24Traders_05() public { _runLargeCampaign("STRESS_24T_500", 500e6, 20005, false, false); }
    function test_Stress_24Traders_06() public { _runLargeCampaign("STRESS_24T_500", 500e6, 20006, true, false); }
    function test_Stress_24Traders_07() public { _runLargeCampaign("STRESS_24T_1K", 1_000e6, 20007, false, false); }
    function test_Stress_24Traders_08() public { _runLargeCampaign("STRESS_24T_1K", 1_000e6, 20008, true, false); }
    function test_Stress_24Traders_09() public { _runLargeCampaign("STRESS_24T_5K", 5_000e6, 20009, false, false); }
    function test_Stress_24Traders_10() public { _runLargeCampaign("STRESS_24T_5K", 5_000e6, 20010, true, false); }
    function test_Stress_24Traders_11() public { _runLargeCampaign("STRESS_24T_10K", 10_000e6, 20011, false, false); }
    function test_Stress_24Traders_12() public { _runLargeCampaign("STRESS_24T_10K", 10_000e6, 20012, true, false); }
    function test_Stress_24Traders_13() public { _runLargeCampaign("STRESS_24T_50K", 50_000e6, 20013, false, false); }
    function test_Stress_24Traders_14() public { _runLargeCampaign("STRESS_24T_50K", 50_000e6, 20014, true, false); }
    function test_Stress_24Traders_15() public { _runLargeCampaign("STRESS_24T_100K", 100_000e6, 20015, false, false); }
    function test_Stress_24Traders_16() public { _runLargeCampaign("STRESS_24T_100K", 100_000e6, 20016, true, false); }
    function test_Stress_24Traders_17() public { _runLargeCampaign("STRESS_24T_1K", 1_000e6, 20017, false, false); }
    function test_Stress_24Traders_18() public { _runLargeCampaign("STRESS_24T_5K", 5_000e6, 20018, false, false); }
    function test_Stress_24Traders_19() public { _runLargeCampaign("STRESS_24T_10K", 10_000e6, 20019, false, false); }
    function test_Stress_24Traders_20() public { _runLargeCampaign("STRESS_24T_50K", 50_000e6, 20020, false, false); }
}
