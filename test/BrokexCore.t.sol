// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @notice Mandatory Tests 1 to 19: Longs (1x, 1.1x, 1.7x, 2x), full/partial close, margin add,
///         Shorts, cap enforcement, close despite cap breach, recalls & PendingLongClose,
///         liquidations, and long/short bad debt (including partial backstop protecting FIFO).
contract BrokexCoreTest is BaseTest {
    // Test 1: Ouverture long x1
    function test_01_OpenLong_1x() public {
        uint256 balBefore = usdc.balanceOf(trader1);
        uint256 vaultDebtBefore = longManager.totalLongDebtUsdc();

        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 100e6, 10_000, 1, _dl());

        // Trader spent EXACTLY 100 USDC (fee deducted from margin, never charged on top)
        assertEq(balBefore - usdc.balanceOf(trader1), 100e6);
        assertGt(shares, 0);

        BrokexTypes.LongPosition memory pos = longManager.getPosition(trader1, address(nvda));
        assertEq(pos.shares, shares);
        assertEq(pos.debtShares, 0);
        assertEq(longManager.totalLongDebtUsdc(), vaultDebtBefore);
        assertEq(nvda.balanceOf(address(longManager)), shares);

        // 1x long can never be liquidated
        BrokexTypes.LongHealth memory h = longManager.getLongHealth(trader1, address(nvda));
        assertFalse(h.liquidatable);
        assertEq(h.healthFactorWad, type(uint256).max);
    }

    // Test 2: Ouverture long x1.1
    function test_02_OpenLong_1_1x() public {
        uint256 balBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        router.openLong(address(nvda), 100e6, 11_000, 1, _dl());

        assertEq(balBefore - usdc.balanceOf(trader1), 100e6);
        // Borrowed = 100 * 0.1 = 10 USDC
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 10e6, 1);
    }

    // Test 3: Ouverture long x1.7
    function test_03_OpenLong_1_7x() public {
        uint256 balBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        router.openLong(address(nvda), 100e6, 17_000, 1, _dl());

        assertEq(balBefore - usdc.balanceOf(trader1), 100e6);
        // Borrowed = 100 * 0.7 = 70 USDC
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 70e6, 1);
    }

    // Test 4: Ouverture long x2 (also verifies cumulative opens & simultaneous long + short with no auto-netting)
    function test_04_OpenLong_2x_AndCumulative() public {
        uint256 balBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        uint128 s1 = router.openLong(address(nvda), 100e6, 20_000, 1, _dl());

        // Exact 100 USDC pulled from trader; 100 USDC lent by Vault; 0.20 USDC open fee split 50/50
        assertEq(balBefore - usdc.balanceOf(trader1), 100e6);
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 100e6, 1);
        assertEq(longManager.brokexAccruedRevenue(), 100_000); // 0.10 USDC (50% of 0.20 USDC)

        // Cumulative second open on same asset increases position
        vm.prank(trader1);
        uint128 s2 = router.openLong(address(nvda), 100e6, 20_000, 1, _dl());
        BrokexTypes.LongPosition memory pos = longManager.getPosition(trader1, address(nvda));
        assertEq(pos.shares, s1 + s2);
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 200e6, 2);

        // Same trader can simultaneously hold a short on the same asset (no auto-netting)
        vm.prank(trader1);
        uint128 shortShares = router.openShort(address(nvda), 50e6, 10_000, type(uint128).max, _dl());
        assertGt(shortShares, 0);
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, s1 + s2);
        assertEq(shortManager.getPosition(trader1, address(nvda)).sharesOwed, shortShares);
    }

    // Test 5: Fermeture long totale
    function test_05_CloseLong_Full() public {
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Price rises 10% -> $165
        _setNvdaPrice(165e18);

        uint256 traderBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        router.closeLong(address(nvda), shares, 1, _dl());

        BrokexTypes.LongPosition memory pos = longManager.getPosition(trader1, address(nvda));
        assertEq(pos.shares, 0);
        assertEq(pos.debtShares, 0);
        assertEq(longManager.totalLongDebtUsdc(), 0);
        assertEq(longManager.totalLongShares(address(nvda)), 0);

        // Trader made profit: initial margin 1000 -> ~1195+ USDC payout
        assertGt(usdc.balanceOf(trader1) - traderBefore, 1_190e6);
    }

    // Test 6: Fermeture long partielle
    function test_06_CloseLong_Partial() public {
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        uint128 half = shares / 2;
        vm.prank(trader1);
        router.closeLong(address(nvda), half, 1, _dl());

        BrokexTypes.LongPosition memory pos = longManager.getPosition(trader1, address(nvda));
        assertEq(pos.shares, shares - half);
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 500e6, 2);
    }

    // Test 7: Ajout de marge long (reduces debt, refunds excess)
    function test_07_AddLongMargin() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 1_000e6, 1);

        // Repay 400 USDC of debt
        vm.prank(trader1);
        uint256 repaid = router.addLongMargin(address(nvda), 400e6);
        assertEq(repaid, 400e6);
        assertApproxEqAbs(longManager.totalLongDebtUsdc(), 600e6, 2);

        // Overpaying 1000 USDC repays remaining 600 and refunds 400 to trader
        uint256 balBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        uint256 repaid2 = router.addLongMargin(address(nvda), 1_000e6);
        assertApproxEqAbs(repaid2, 600e6, 2);
        assertEq(longManager.totalLongDebtUsdc(), 0);
        assertApproxEqAbs(balBefore - usdc.balanceOf(trader1), 600e6, 2);
    }

    // Test 8: Ouverture short
    function test_08_OpenShort() public {
        // Seed long inventory first so shorts can borrow physical shares
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        uint256 shortBalBefore = usdc.balanceOf(shortTrader1);
        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Exact 1000 USDC pulled from shortTrader1
        assertEq(shortBalBefore - usdc.balanceOf(shortTrader1), 1_000e6);
        assertGt(borrowed, 0);

        BrokexTypes.ShortPosition memory sp = shortManager.getPosition(shortTrader1, address(nvda));
        // Notional = 2000 USDC; openFee = 0.1% * 2000 = 2 USDC; netMargin = 998 USDC; collateral = 998 + 2000 = 2998
        assertEq(sp.sharesOwed, borrowed);
        assertEq(sp.debtNotionalUsdc, 2_000e6);
        assertEq(sp.collateralUsdc, 2_998e6);
        assertEq(sp.aprBps, 1000);
        assertEq(shortManager.totalShortCollateralUsdc(), 2_998e6);
        // Open fee (2 USDC) is immediately claimable BROKEX revenue
        assertEq(shortManager.claimableBrokexRevenue(), 2e6);
        assertEq(longManager.totalBorrowedShares(address(nvda)), borrowed);
    }

    // Test 9: Fermeture short totale
    function test_09_CloseShort_Full() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Price drops 10% -> $135 -> short profits ~$200
        _setNvdaPrice(135e18);

        uint256 balBefore = usdc.balanceOf(shortTrader1);
        vm.prank(shortTrader1);
        router.closeShort(address(nvda), borrowed, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory sp = shortManager.getPosition(shortTrader1, address(nvda));
        assertEq(sp.sharesOwed, 0);
        assertEq(sp.collateralUsdc, 0);
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
        assertEq(shortManager.totalShortCollateralUsdc(), 0);
        assertGt(usdc.balanceOf(shortTrader1) - balBefore, 1_190e6);
    }

    // Test 10: Fermeture short partielle
    function test_10_CloseShort_Partial() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        uint128 half = borrowed / 2;
        vm.prank(shortTrader1);
        router.closeShort(address(nvda), half, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory sp = shortManager.getPosition(shortTrader1, address(nvda));
        assertEq(sp.sharesOwed, borrowed - half);
        assertEq(longManager.totalBorrowedShares(address(nvda)), borrowed - half);
        assertApproxEqAbs(sp.debtNotionalUsdc, 1_000e6, 2);
    }

    // Test 11: Ajout de marge short
    function test_11_AddShortMargin() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());
        uint128 collatBefore = shortManager.getPosition(shortTrader1, address(nvda)).collateralUsdc;

        vm.prank(shortTrader1);
        router.addShortMargin(address(nvda), 500e6);

        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).collateralUsdc, collatBefore + 500e6);
        assertEq(shortManager.totalShortCollateralUsdc(), collatBefore + 500e6);
    }

    // Test 12 & 13: Plafond short & dépassement du plafond short
    function test_12_13_ShortCap_And_ExceedReverts() public {
        // Long buys ~$2000 worth of NVDAc
        vm.prank(trader1);
        router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Short cap is 50% -> ~$900 notional succeeds
        vm.prank(shortTrader1);
        router.openShort(address(nvda), 450e6, 20_000, type(uint128).max, _dl());

        // Opening another $200 notional pushes borrowed > 50% -> MUST REVERT ShortCapExceeded
        vm.prank(shortTrader2);
        vm.expectRevert(BrokexTypes.ShortCapExceeded.selector);
        router.openShort(address(nvda), 100e6, 20_000, type(uint128).max, _dl());
    }

    // Test 14: Fermeture short malgré dépassement du plafond
    function test_14_CloseShort_DespiteCapExceeded() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), 900e6, 20_000, type(uint128).max, _dl());

        // Owner lowers maxShortBorrowBps to 10% -> current ratio (~45%) now exceeds cap
        vm.prank(owner);
        registry.setAssetRiskParams(address(nvda), 10_000, 20_000, 20_000, 6000, 8500, 1500, 1000);

        // New short reverts, BUT closing existing short MUST SUCCEED
        vm.prank(shortTrader2);
        vm.expectRevert(BrokexTypes.ShortCapExceeded.selector);
        router.openShort(address(nvda), 100e6, 10_000, type(uint128).max, _dl());

        vm.prank(shortTrader1);
        router.closeShort(address(nvda), borrowed, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
    }

    // Test 15: Rappel de shorts + PendingLongClose irrévocable & expiration propre
    function test_15_ShortRecall_And_PendingLongClose() public {
        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());

        // Short borrows ~45% of long shares
        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 900e6, 20_000, type(uint128).max, _dl());

        // Trader1 tries immediate full close -> reverts InsufficientFreeShares (borrowed by short!)
        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.InsufficientFreeShares.selector);
        router.closeLong(address(nvda), longShares, 1, _dl());

        // Keeper cannot recall before on-chain recall deficit exists
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.NoRecallNeeded.selector);
        longManager.recallShort(address(nvda), shortTrader1, shortShares, type(uint128).max, _dl());

        // Trader1 submits irrevocable PendingLongClose
        uint48 reqDl = uint48(block.timestamp + 30 minutes);
        vm.prank(trader1);
        router.requestLongClose(address(nvda), longShares, 1, reqDl);

        uint256 deficit = longManager.recallDeficit(address(nvda));
        assertEq(deficit, shortShares);

        // Expiration before deadline reverts
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.PendingCloseNotExpired.selector);
        longManager.expirePendingLongClose(address(nvda), trader1);

        // Keeper recalls exact deficit from shortTrader1
        vm.prank(keeper);
        longManager.recallShort(address(nvda), shortTrader1, uint128(deficit), type(uint128).max, _dl());
        assertEq(longManager.recallDeficit(address(nvda)), 0);
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);

        // Keeper executes PendingLongClose now that physical shares are returned
        vm.prank(keeper);
        longManager.executePendingLongClose(address(nvda), trader1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.totalLongShares(address(nvda)), 0);
    }

    function test_15b_PendingLongClose_CleanExpiration() public {
        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 900e6, 20_000, type(uint128).max, _dl());

        uint48 reqDl = uint48(block.timestamp + 10 minutes);
        vm.prank(trader1);
        router.requestLongClose(address(nvda), longShares, 1, reqDl);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, longShares);

        // Advance past deadline -> permissionless expiration releases reservation cleanly
        vm.warp(reqDl + 1);
        vm.prank(keeper);
        longManager.expirePendingLongClose(address(nvda), trader1);

        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);
        assertEq(longManager.pendingRecallShares(address(nvda)), 0);
    }

    // Test 16: Liquidation long (normal, zero bad debt, no extra liquidation penalty)
    function test_16_LiquidateLong() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Healthy at $150 -> liquidation reverts
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.NotLiquidatable.selector);
        longManager.liquidateLong(address(nvda), trader1, 0, 1, _dl());

        // Drop price to $85 -> value ~$1131, debt $1000 -> LTV = 88.4% > 85% liqLtv
        _setNvdaPrice(85e18);
        BrokexTypes.LongHealth memory h = longManager.getLongHealth(trader1, address(nvda));
        assertTrue(h.liquidatable);
        assertLt(h.healthFactorWad, 1e18);

        uint256 traderBefore = usdc.balanceOf(trader1);
        uint256 vaultBefore = vault.totalAssets();
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, 0, 1, _dl());

        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        // Remaining equity returned to trader (no liquidation penalty beyond normal close fee)
        assertGt(usdc.balanceOf(trader1), traderBefore);
        assertGe(vault.totalAssets(), vaultBefore);
    }

    // Test 17: Liquidation short (normal, zero bad debt)
    function test_17_LiquidateShort() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Healthy at $150
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.NotLiquidatable.selector);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, type(uint128).max, _dl());

        // Price rises to $200 -> buyback ~$2668, collateral $2998, marginRatio = 12.3% < 15% -> liquidatable!
        _setNvdaPrice(200e18);
        BrokexTypes.ShortHealth memory sh = shortManager.getShortHealth(shortTrader1, address(nvda));
        assertTrue(sh.liquidatable);
        assertLt(sh.healthFactorWad, 1e18);

        uint256 traderBefore = usdc.balanceOf(shortTrader1);
        uint256 vaultBefore = vault.totalAssets();
        vm.prank(keeper);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, type(uint128).max, _dl());

        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(vault.totalAssets(), vaultBefore);
        assertGt(usdc.balanceOf(shortTrader1), traderBefore);
    }

    // Test 18: Mauvaise dette long
    function test_18_LongBadDebt() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        uint256 navBefore = vault.totalAssets();

        // Severe gap crash to $50 -> value ~$665 < $1000 debt (~$335 bad debt!)
        _setNvdaPrice(50e18);

        // Before liquidation, Vault NAV is independent of market prices (no estimated credit provisions)
        assertEq(vault.totalAssets(), navBefore);

        uint256 vaultUsdcBefore = usdc.balanceOf(address(vault));
        uint256 debtBefore = longManager.totalLongDebtUsdc();
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, 0, 1, _dl());

        uint256 recovered = usdc.balanceOf(address(vault)) - vaultUsdcBefore;
        uint256 realizedShortfall = debtBefore - recovered;
        assertGt(realizedShortfall, 300e6);
        assertEq(longManager.totalLongDebtUsdc(), 0);
        // Realized bad debt is reflected exactly once in NAV (no double deduction)
        assertEq(navBefore - vault.totalAssets(), realizedShortfall);
    }

    // Test 19: Mauvaise dette short + backstop via LongManager + protection stricte de la réserve FIFO
    function test_19_ShortBadDebt_BackstopProtectsFifo() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Extreme gap rally to $300 -> buyback ~$4002 > $2998 collateral (~$1004 deficit)
        _setNvdaPrice(300e18);

        // LP1 queues almost ALL Vault shares in FIFO so free backstop liquidity is only ~500 USDC
        // Vault has 90,000 idle + 10,000 long debt = 100,000 NAV; queuing 99.5% leaves ~500 free for backstop
        uint256 lp1Shares = vault.balanceOf(lp1);
        uint256 sharesToQueue = (lp1Shares * 95) / 100;
        vm.prank(lp1);
        vault.requestRedeem(sharesToQueue);
        assertEq(vault.availableLiquidityForBackstop(), 0);

        // Full liquidation needs ~$1004 backstop > availableLiquidityForBackstop -> MUST REVERT to protect FIFO!
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.BackstopInsufficient.selector);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, type(uint128).max, _dl());

        // Partial liquidation (half the shares -> buyback ~$2001 <= $2998 collateral, 0 deficit) SUCCEEDS!
        uint128 half = borrowed / 2;
        vm.prank(keeper);
        shortManager.liquidateShort(address(nvda), shortTrader1, half, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, borrowed - half);

        // Now add new LP2 liquidity so Vault has plenty of free liquidity above FIFO reserve
        vm.prank(lp2);
        vault.deposit(20_000e6, lp2);

        // Complete liquidation of remaining underwater shares now uses verified backstop via LongManager
        uint256 vaultBeforeBackstop = usdc.balanceOf(address(vault));
        vm.prank(keeper);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, type(uint128).max, _dl());

        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
        uint256 backstopPaid = vaultBeforeBackstop - usdc.balanceOf(address(vault));
        assertGt(backstopPaid, 900e6);
        // FIFO reserve remained strictly intact and processable!
        assertGe(usdc.balanceOf(address(vault)), vault.queuedWithdrawalAssets());
    }
}
