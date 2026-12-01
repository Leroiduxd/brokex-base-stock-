// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @notice Mandatory Tests 20 to 29 + ERC-4626 inflation attack protection (decimalsOffset = 3)
///         + FIFO blacklist fallback resilience.
contract BrokexVaultAaveFeesTest is BaseTest {
    // Test 20: Calcul de NAV (includes idle + Aave + long receivables + accrued interest - provisions;
    //         strictly excludes short collateral, short sale proceeds, short Aave yield, BROKEX revenue)
    function test_20_VaultNav_ExcludesShortCollateralAndBrokexRevenue() public {
        uint256 nav0 = vault.totalAssets();
        assertEq(nav0, 100_000e6);

        // Open a 2x long (borrows 5,000 USDC; 0.1% open fee on 10,000 = 10 USDC -> 5 LP, 5 BROKEX)
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        uint256 navAfterLong = vault.totalAssets();
        // Vault gained exact 5 USDC LP open fee; BROKEX's 5 USDC is NOT in Vault NAV!
        assertApproxEqAbs(navAfterLong, 100_005e6, 2);

        // Open a short with 2,000 USDC margin (2x -> 4,000 notional -> ~5,996 USDC collateral in ShortManager)
        vm.prank(shortTrader1);
        router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());

        // Vault NAV MUST NOT change from short collateral or short open fee!
        assertEq(vault.totalAssets(), navAfterLong);
    }

    // Test 21: Calcul des intérêts longs (global index, kinked APR, 100% LP)
    function test_21_LongInterestAccrual() public {
        // Borrow 50,000 USDC out of 100,000 Vault -> 50% utilization
        // Optimal util = 80%, minApr = 2%, optimalApr = 8% -> APR at 50% util = 2% + 6% * (50/80) = 5.75% (575 bps)
        vm.prank(trader1);
        router.openLong(address(nvda), 50_000e6, 20_000, 1, _dl());

        uint256 apr = longManager.currentLongAprBps();
        assertApproxEqAbs(apr, 575, 2);

        uint256 debt0 = longManager.totalLongDebtUsdc();
        uint256 nav0 = vault.totalAssets();

        // Warp 365 days
        vm.warp(block.timestamp + 365 days);
        longManager.accrueLongInterest();

        uint256 debt1 = longManager.totalLongDebtUsdc();
        // Expected ~5.75% of 50,000 = ~2,875 USDC interest, 100% accruing to Vault NAV!
        assertApproxEqAbs(debt1 - debt0, 2_875e6, 10e6);
        assertApproxEqAbs(vault.totalAssets() - nav0, debt1 - debt0, 2);
    }

    // Test 22: Calcul des intérêts shorts (fixed APR at open, weighted average on increase, 100% BROKEX)
    function test_22_ShortInterest_FixedAndWeightedOnIncrease() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 20_000e6, 20_000, 1, _dl());

        // Open short #1 at 10% APR (1000 bps) for 2,000 USDC notional
        vm.prank(shortTrader1);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Warp 182.5 days -> ~100 USDC accrued (5% of 2,000)
        vm.warp(block.timestamp + 182 days + 12 hours);
        BrokexTypes.ShortPosition memory spMid = shortManager.getPosition(shortTrader1, address(nvda));
        assertApproxEqAbs(spMid.accruedInterestUsdc, 100e6, 1e6);

        // Owner changes asset short APR to 20% (2000 bps) -> MUST NOT retroactively alter already accrued interest
        vm.prank(owner);
        registry.setAssetShortApr(address(nvda), 2000);
        nvdaFeed.setPrice(INITIAL_NVDA_CL); // refresh feed after warp

        // Increase short by another 2,000 USDC notional -> new weighted APR = (2000*1000 + 2000*2000)/4000 = 1500 bps (15%)
        vm.prank(shortTrader1);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory spAfterInc = shortManager.getPosition(shortTrader1, address(nvda));
        assertEq(spAfterInc.aprBps, 1500);
        assertApproxEqAbs(spAfterInc.accruedInterestUsdc, 100e6, 1e6);

        // Warp another 365 days -> +15% of 4,000 = +600 USDC -> total ~700 USDC accrued
        vm.warp(block.timestamp + 365 days);
        nvdaFeed.setPrice(INITIAL_NVDA_CL);
        BrokexTypes.ShortPosition memory spEnd = shortManager.getPosition(shortTrader1, address(nvda));
        assertApproxEqAbs(spEnd.accruedInterestUsdc, 700e6, 2e6);
    }

    // Test 23 & 24: Distribution des revenus & réclamation Treasury (never touches trader principal or LP funds)
    function test_23_24_RevenueDistribution_And_TreasuryClaim() public {
        uint256 nav0 = vault.totalAssets();

        // Long open (20,000 notional -> 20 USDC fee: 10 BROKEX, 10 LP)
        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());
        assertEq(longManager.brokexAccruedRevenue(), 10e6);
        assertApproxEqAbs(vault.totalAssets() - nav0, 10e6, 2);

        // Short open (4,000 notional -> 4 USDC fee: 100% BROKEX)
        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());
        assertEq(shortManager.claimableBrokexRevenue(), 4e6);

        // Non-owner cannot claim revenue
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        longManager.claimRevenue();

        vm.prank(operator);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        shortManager.claimRevenue();

        // Owner claims LongManager + ShortManager revenue -> goes strictly to Treasury
        uint256 treasBefore = usdc.balanceOf(treasury);
        vm.startPrank(owner);
        longManager.claimRevenue();
        shortManager.claimRevenue();
        vm.stopPrank();

        assertEq(usdc.balanceOf(treasury) - treasBefore, 14e6);
        // Short collateral principal is 100% intact!
        assertEq(usdc.balanceOf(address(shortManager)), shortManager.totalShortCollateralUsdc());
        assertEq(shortManager.claimableBrokexRevenue(), 0);

        // Second claim reverts NothingToClaim (cannot touch trader principal!)
        vm.prank(owner);
        vm.expectRevert(BrokexTypes.NothingToClaim.selector);
        shortManager.claimRevenue();

        // Close short & long cleanly to confirm full solvency
        vm.prank(shortTrader1);
        router.closeShort(address(nvda), shortShares, type(uint128).max, _dl());
        vm.prank(trader1);
        router.closeLong(address(nvda), longShares, 1, _dl());
    }

    // Test 25, 26, 27: Dépôt Aave V4, Retrait Aave V4 (yield real accounting), Désactivation Aave + Keeper retry
    function test_25_26_27_AaveV4_Deposit_Withdraw_Yield_And_Disable() public {
        // Seed long + short so both Vault and ShortManager have USDC
        vm.prank(trader1);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());
        vm.prank(shortTrader1);
        router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());

        // Enable global + Vault + Short Aave compartments
        vm.startPrank(owner);
        registry.setGlobalAaveEnabled(true);
        registry.setVaultAaveConfig(
            BrokexTypes.AaveCompartmentConfig({
                enabled: true,
                localReserveBps: 2000,
                maxUtilStopDepositBps: 8500,
                criticalUtilWithdrawBps: 9200,
                minDepositUsdc: 100e6
            })
        );
        registry.setShortAaveConfig(
            BrokexTypes.AaveCompartmentConfig({
                enabled: true,
                localReserveBps: 2000,
                maxUtilStopDepositBps: 8500,
                criticalUtilWithdrawBps: 9200,
                minDepositUsdc: 100e6
            })
        );
        vm.stopPrank();

        // Permissionless Keeper deposits surplus USDC into Aave V4 for both independent compartments
        vm.startPrank(keeper);
        vault.rebalanceAave();
        shortManager.rebalanceAave();
        vm.stopPrank();

        uint256 vaultSupplied = vault.aaveSuppliedAssets();
        uint256 shortSupplied = shortManager.aaveSuppliedAssets();
        assertGt(vaultSupplied, 70_000e6); // ~80% of 90,000 idle
        assertGt(shortSupplied, 4_500e6); // ~80% of ~6,000 short collateral

        // Simulate real Aave V4 yield (e.g. +1,000 USDC minted into Aave Hub)
        usdc.mint(address(aaveHub), 1_000e6);
        aaveHub.simulateYield(1_000e6);

        // Vault Aave yield belongs 100% to LP NAV; ShortManager Aave yield belongs 100% to BROKEX!
        assertGt(vault.aaveSuppliedAssets(), vaultSupplied);
        assertGt(shortManager.aaveSuppliedAssets(), shortSupplied);
        assertGt(shortManager.claimableBrokexRevenue(), 4e6); // 4 USDC open fee + real Aave yield!

        // Simulate critical Aave utilization (95% > 92% critical) with partial Hub liquidity
        uint256 hubTotal = aaveHub.totalSuppliedAssets();
        aaveHub.setSimulatedOwed((hubTotal * 95) / 100); // only 5% liquidity currently free

        // Owner disables Aave globally -> attempts immediate partial withdrawal of available Hub liquidity
        vm.prank(owner);
        registry.setGlobalAaveEnabled(false);

        // Some funds remain in Aave because Hub liquidity was 95% utilized
        assertGt(vault.aaveSuppliedAssets(), 0);

        // Hub liquidity recovers -> permissionless Keeper recovers ALL remaining funds!
        aaveHub.setSimulatedOwed(0);
        vm.startPrank(keeper);
        vault.withdrawFromAaveOnDisable();
        shortManager.withdrawFromAaveOnDisable();
        vm.stopPrank();

        assertEq(vault.aaveSuppliedAssets(), 0);
        assertEq(shortManager.aaveSuppliedAssets(), 0);

        // Owner claims ShortManager BROKEX yield -> trader collateral principal remains 100% untouched
        uint256 treasBefore = usdc.balanceOf(treasury);
        vm.prank(owner);
        shortManager.claimRevenue();
        assertGt(usdc.balanceOf(treasury) - treasBefore, 4e6);
        assertEq(usdc.balanceOf(address(shortManager)), shortManager.totalShortCollateralUsdc());
    }

    // Test 28 & 29: Retraits FIFO, Retraits partiels FIFO, participation PnL en file, protection anti-saut de file & blacklist
    function test_28_29_FifoWithdrawals_PartialAndFull_AndBlacklistFallback() public {
        // LP2 also deposits 100,000 USDC -> Vault has 200,000 USDC
        vm.prank(lp2);
        vault.deposit(100_000e6, lp2);

        // Trader1 borrows 150,000 USDC on a 2x long -> Vault only has 50,000 USDC idle!
        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 150_000e6, 20_000, 1, _dl());

        // LP1 requests full redeem (~100,000 USDC) -> succeeds even with open trades
        uint256 lp1Shares = vault.balanceOf(lp1);
        vm.prank(lp1);
        vault.requestRedeem(lp1Shares);

        // LP2 queues second (~100,000 USDC)
        uint256 lp2Shares = vault.balanceOf(lp2);
        vm.prank(lp2);
        vault.requestRedeem(lp2Shares);

        // Instant withdraw/redeem blocked while queue is non-empty!
        assertEq(vault.maxWithdraw(lp1), 0);
        assertEq(vault.maxRedeem(lp2), 0);

        // New leveraged long CANNOT borrow freed cash while FIFO reserve is unsatisfied!
        vm.prank(trader2);
        vm.expectRevert(BrokexTypes.InsufficientVaultLiquidity.selector);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());

        // Keeper processes FIFO with 50,000 idle -> PARTIAL payment to LP1 ONLY (LP2 receives 0, strict FIFO!)
        uint256 lp1Before = usdc.balanceOf(lp1);
        uint256 lp2Before = usdc.balanceOf(lp2);
        vm.prank(keeper);
        vault.processWithdrawals(10);

        uint256 lp1Partial = usdc.balanceOf(lp1) - lp1Before;
        assertApproxEqAbs(lp1Partial, 50_000e6, 200e6);
        assertEq(usdc.balanceOf(lp2), lp2Before); // LP2 untouched!
        assertEq(vault.queueHead(), 0); // Head still LP1 with remaining shares!

        // Time passes: remaining queued shares STILL earn long interest PnL until paid!
        vm.warp(block.timestamp + 180 days);
        nvdaFeed.setPrice(INITIAL_NVDA_CL);
        longManager.accrueLongInterest();

        // Blacklist LP1 to verify FIFO NEVER bricks even if head LP is USDC-blacklisted!
        usdc.setBlacklisted(lp1, true);

        // Trader1 closes long -> frees ~150,000+ USDC back to Vault
        vm.prank(trader1);
        router.closeLong(address(nvda), longShares, 1, _dl());

        // Keeper processes remaining FIFO: LP1's remainder credited to claimableUsdc, LP2 paid in full!
        vm.prank(keeper);
        vault.processWithdrawals(10);

        assertEq(vault.totalQueuedShares(), 0);
        assertEq(vault.queueHead(), 2);
        assertGt(vault.claimableUsdc(lp1), 50_000e6); // earned interest while waiting!
        assertGt(usdc.balanceOf(lp2) - lp2Before, 100_000e6); // LP2 also earned interest!

        // Once un-blacklisted, LP1 pulls their credited USDC cleanly
        usdc.setBlacklisted(lp1, false);
        uint256 lp1BalPreClaim = usdc.balanceOf(lp1);
        uint256 expectedClaim = vault.claimableUsdc(lp1);
        vm.prank(lp1);
        vault.claimWithdrawal();
        assertEq(usdc.balanceOf(lp1) - lp1BalPreClaim, expectedClaim);
        assertEq(vault.totalUnclaimedUsdc(), 0);
    }

    // Special Required Test (Decision #6): ERC-4626 decimalsOffset = 3 first-depositor inflation attack resistance
    function test_ERC4626_DecimalsOffset3_InflationAttackProtection() public {
        // Deploy a fresh Vault with 0 deposits
        BrokexVault freshVault = new BrokexVault(address(registry));
        assertEq(freshVault.decimals(), 9); // 6 (USDC) + 3 (offset)

        address attacker = makeAddr("attacker");
        address victim = makeAddr("victim");
        _fundAndApprove(attacker, 20_000e6, address(freshVault));
        _fundAndApprove(victim, 10_000e6, address(freshVault));

        // Attacker deposits 1 wei of USDC, then directly donates 10,000 USDC to inflate share price
        vm.startPrank(attacker);
        freshVault.deposit(1, attacker);
        usdc.transfer(address(freshVault), 10_000e6);
        vm.stopPrank();

        // Victim deposits 10,000 USDC -> MUST NOT lose funds to rounding (decimalsOffset = 3 yields 1000x virtual shares)
        vm.prank(victim);
        uint256 victimShares = freshVault.deposit(10_000e6, victim);
        assertGt(victimShares, 0);

        uint256 victimRedeemable = freshVault.previewRedeem(victimShares);
        // Victim keeps > 99.9% of deposit; attacker loses their donation instead of stealing victim's deposit!
        assertGt(victimRedeemable, 9_990e6);
    }

    // -------------------------------------------------------------------------
    // Interest Synchronization & Non-Retroactivity Tests (LONG & SHORT)
    // -------------------------------------------------------------------------

    /// @notice Verifies that changing LongRateConfig after several days checkpoints accrued interest
    ///         under the OLD curve first, preserves those exact interests, and applies the NEW curve
    ///         strictly to time elapsed AFTER the update.
    function test_LongRateChange_CheckpointsOldCurve_AppliesNewCurveForwardOnly() public {
        // Borrow 50,000 USDC out of 100,000 Vault (~50% utilization)
        // Old curve: min=200, opt=800, max=4000, optUtil=8000 -> ~575 bps (5.75% APR)
        vm.prank(trader1);
        router.openLong(address(nvda), 50_000e6, 20_000, 1, _dl());

        uint256 debtStart = longManager.totalLongDebtUsdc();
        uint256 oldApr = longManager.currentLongAprBps();
        assertApproxEqAbs(oldApr, 575, 2);

        // Advance 30 days WITHOUT calling accrueLongInterest() manually
        vm.warp(block.timestamp + 30 days);
        uint256 expectedIndexAfter30d = longManager.previewLongDebtIndex();
        uint256 expectedDebtAfter30d = longManager.totalLongDebtUsdc();

        // Owner updates LONG rate curve to a much higher curve: min=2000 (20%), opt=4000 (40%), max=10000 (100%)
        BrokexTypes.LongRateConfig memory newCfg = BrokexTypes.LongRateConfig({
            minAprBps: 2000,
            optimalAprBps: 4000,
            maxAprBps: 10_000,
            optimalUtilizationBps: 8000
        });
        vm.prank(owner);
        registry.setLongRateConfig(newCfg);

        // 1. Index & timestamp were atomically checkpointed under the OLD curve
        assertEq(longManager.lastIndexUpdate(), uint48(block.timestamp));
        assertEq(longManager.longDebtIndex(), expectedIndexAfter30d);
        assertEq(longManager.totalLongDebtUsdc(), expectedDebtAfter30d);
        // Period 1 interest (~5.75% * 30/365 * 50,000 ≈ 236.3 USDC, NOT ~1,336 USDC from new curve!)
        uint256 period1Interest = expectedDebtAfter30d - debtStart;
        assertApproxEqAbs(period1Interest, 236e6, 3e6);

        // 2. New curve applies ONLY after the change (at ~50.1% util -> 20% + 20%*(50.1/80) ≈ 32.5% = 3253 bps)
        uint256 newApr = longManager.currentLongAprBps();
        assertApproxEqAbs(newApr, 3253, 20);

        // Advance another 30 days under the NEW curve
        vm.warp(block.timestamp + 30 days);
        longManager.accrueLongInterest();

        uint256 debtAfter60d = longManager.totalLongDebtUsdc();
        uint256 period2Interest = debtAfter60d - expectedDebtAfter30d;
        // Expected Period 2 interest ≈ 32.53% * 30/365 * 50,236 ≈ 1,343 USDC
        assertApproxEqAbs(period2Interest, 1_343e6, 15e6);
        // Total interest == exact sum of period1 (old curve) + period2 (new curve)
        assertEq(debtAfter60d - debtStart, period1Interest + period2Interest);
    }

    /// @notice Verifies atomicity: if LongManager.accrueLongInterest() reverts, setLongRateConfig() reverts
    ///         and preserves the previous curve unchanged.
    function test_LongRateChange_AtomicRevertIfCheckpointFails() public {
        BrokexTypes.LongRateConfig memory oldCfg = registry.getLongRateConfig();

        vm.mockCallRevert(
            address(longManager),
            abi.encodeWithSelector(longManager.accrueLongInterest.selector),
            bytes("CHECKPOINT_FAILED")
        );

        BrokexTypes.LongRateConfig memory newCfg = BrokexTypes.LongRateConfig({
            minAprBps: 1000,
            optimalAprBps: 2000,
            maxAprBps: 6000,
            optimalUtilizationBps: 8000
        });
        vm.prank(owner);
        vm.expectRevert(bytes("CHECKPOINT_FAILED"));
        registry.setLongRateConfig(newCfg);

        vm.clearMockedCalls();
        BrokexTypes.LongRateConfig memory currentCfg = registry.getLongRateConfig();
        assertEq(currentCfg.minAprBps, oldCfg.minAprBps);
        assertEq(currentCfg.optimalAprBps, oldCfg.optimalAprBps);
        assertEq(currentCfg.maxAprBps, oldCfg.maxAprBps);
    }

    /// @notice Verifies SHORT rate change does NOT retroactively modify an existing untouched short position,
    ///         and increasing a SHORT after rate change preserves past accrued interest while weighting new APR forward.
    function test_ShortRateChange_NonRetroactive_ExistingAndIncreasedPositions() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 20_000e6, 20_000, 1, _dl());

        // ShortTrader1 (stays untouched) and ShortTrader2 (will increase later) both open at 10% APR (1000 bps)
        vm.prank(shortTrader1);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl()); // 2,000 USDC notional
        vm.prank(shortTrader2);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl()); // 2,000 USDC notional

        // Warp 36.5 days (0.1 year) -> ~20 USDC accrued each at 10% APR
        vm.warp(block.timestamp + 36 days + 12 hours);
        nvdaFeed.setPrice(INITIAL_NVDA_CL);

        // Owner raises asset short APR from 10% (1000 bps) to 30% (3000 bps)
        vm.prank(owner);
        registry.setAssetShortApr(address(nvda), 3000);

        // ShortTrader2 increases position by another 2,000 USDC notional at the new 30% APR
        // Weighted APR = (2000*1000 + 2000*3000) / 4000 = 2000 bps (20%)
        vm.prank(shortTrader2);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory sp1Mid = shortManager.getPosition(shortTrader1, address(nvda));
        BrokexTypes.ShortPosition memory sp2Mid = shortManager.getPosition(shortTrader2, address(nvda));
        assertEq(sp1Mid.aprBps, 1000); // untouched position STILL at 10%!
        assertEq(sp2Mid.aprBps, 2000); // increased position weighted to 20%!
        assertApproxEqAbs(sp1Mid.accruedInterestUsdc, 20e6, 0.5e6);
        assertApproxEqAbs(sp2Mid.accruedInterestUsdc, 20e6, 0.5e6); // past 36.5d preserved at 10%!

        // Warp another 36.5 days (0.1 year)
        vm.warp(block.timestamp + 36 days + 12 hours);
        BrokexTypes.ShortPosition memory sp1End = shortManager.getPosition(shortTrader1, address(nvda));
        BrokexTypes.ShortPosition memory sp2End = shortManager.getPosition(shortTrader2, address(nvda));

        // ShortTrader1: 0.2 year * 10% * 2,000 = ~40 USDC total (ZERO impact from 30% rate change!)
        assertApproxEqAbs(sp1End.accruedInterestUsdc, 40e6, 1e6);
        // ShortTrader2: 20 USDC (old 0.1y @ 10% on 2k) + 80 USDC (new 0.1y @ 20% on 4k) = ~100 USDC total!
        assertApproxEqAbs(sp2End.accruedInterestUsdc, 100e6, 1e6);
    }
}
