// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {BaseTest} from "./BaseTest.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @notice Exhaustive tests for adaptive close orders (actualSharesToClose = min(order.amount, currentShares)),
///         proportional slippage recalculation, empty-position cleanup without revert, reservation coherence,
///         and PendingLongClose auto-adjustment (all 14 mandatory scenarios).
contract BrokexAdaptiveCloseOrdersTest is BaseTest {
    // Helper: open a Long with ~10 shares (10 * $150 = $1,500 notional -> margin $755 @ 2x)
    function _openLongApprox10(address trader) internal returns (uint128 shares) {
        vm.prank(trader);
        shares = router.openLong(address(nvda), 755e6, 20_000, 1, _dl());
        assertGe(shares, 10e8);
    }

    // Helper: open a Short with ~10 shares (seed large long inventory on trader2 first)
    function _openShortApprox10(address sTrader) internal returns (uint128 sharesOwed) {
        vm.prank(trader2);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(sTrader);
        sharesOwed = router.openShort(address(nvda), 755e6, 20_000, type(uint128).max, _dl());
        assertGe(sharesOwed, 10e8);
    }

    // -------------------------------------------------------------------------
    // Test 1: LONG — 10 shares, order of 5, forced close of 7 -> order closes remaining 3
    // -------------------------------------------------------------------------
    function test_Adaptive_01_Long_Order5_ForceClose7_ClosesRemaining3() public {
        uint128 total = _openLongApprox10(trader1);
        uint128 orderQty = (total * 5) / 10;
        uint128 forceQty = (total * 7) / 10;
        uint128 expectedRem = total - forceQty;

        vm.prank(trader1);
        uint256 oid = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, orderQty, 155e18, 0, uint48(block.timestamp + 1 days)
        );
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, orderQty);

        // Owner force-closes 70% -> only ~30% remain, reservedCloseShares clamped to expectedRem
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, forceQty, 1, _dl());

        BrokexTypes.LongPosition memory mid = longManager.getPosition(trader1, address(nvda));
        assertEq(mid.shares, expectedRem);
        assertEq(mid.reservedCloseShares, expectedRem);

        // Price rises to $160 -> Keeper triggers order -> closes exact remaining 3 shares!
        _setNvdaPrice(160e18);

        vm.expectEmit(true, true, true, false, address(router));
        emit BrokexRouter.CloseOrderExecuted(
            oid, trader1, address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, orderQty, expectedRem, 0
        );

        vm.prank(keeper);
        router.executeOrder(oid, 1, _dl());

        BrokexTypes.LongPosition memory end = longManager.getPosition(trader1, address(nvda));
        assertEq(end.shares, 0);
        assertEq(end.reservedCloseShares, 0);
        (, , , , , , , , , bool active) = router.orders(oid);
        assertFalse(active);
    }

    // -------------------------------------------------------------------------
    // Test 2: SHORT — 10 shares, order of 5, forced close of 7 -> order closes remaining 3
    // -------------------------------------------------------------------------
    function test_Adaptive_02_Short_Order5_ForceClose7_ClosesRemaining3() public {
        uint128 total = _openShortApprox10(shortTrader1);
        uint128 orderQty = (total * 5) / 10;
        uint128 forceQty = (total * 7) / 10;
        uint128 expectedRem = total - forceQty;

        vm.prank(shortTrader1);
        uint256 oid = router.createCloseOrder(
            address(nvda),
            BrokexTypes.OrderType.LIMIT_CLOSE_SHORT,
            orderQty,
            145e18,
            0,
            uint48(block.timestamp + 1 days)
        );
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).reservedCloseShares, orderQty);

        // Owner force-closes 70% -> ~30% remain
        vm.prank(owner);
        shortManager.forceCloseShort(address(nvda), shortTrader1, forceQty, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory mid = shortManager.getPosition(shortTrader1, address(nvda));
        assertEq(mid.sharesOwed, expectedRem);
        assertEq(mid.reservedCloseShares, expectedRem);

        // Price drops to $140 -> Keeper triggers order -> closes exact remaining 3 shares!
        _setNvdaPrice(140e18);
        vm.prank(keeper);
        router.executeOrder(oid, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory end = shortManager.getPosition(shortTrader1, address(nvda));
        assertEq(end.sharesOwed, 0);
        assertEq(end.reservedCloseShares, 0);
        (, , , , , , , , , bool active) = router.orders(oid);
        assertFalse(active);
    }

    // -------------------------------------------------------------------------
    // Test 3: LONG — 10 shares, order of 5, forced close of 2 (8 remain) -> order closes exact 5
    // -------------------------------------------------------------------------
    function test_Adaptive_03_Long_Order5_ForceClose2_ClosesExact5() public {
        uint128 total = _openLongApprox10(trader1);
        uint128 orderQty = (total * 5) / 10;
        uint128 forceQty = (total * 2) / 10;

        vm.prank(trader1);
        uint256 oid = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, orderQty, 155e18, 0, uint48(block.timestamp + 1 days)
        );

        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, forceQty, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, total - forceQty);

        _setNvdaPrice(160e18);
        vm.prank(keeper);
        router.executeOrder(oid, 1, _dl());

        // Exact 5 shares closed -> 3 shares remain!
        BrokexTypes.LongPosition memory end = longManager.getPosition(trader1, address(nvda));
        assertEq(end.shares, total - forceQty - orderQty);
        assertEq(end.reservedCloseShares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 4: SHORT — 10 shares, order of 5, forced close of 2 (8 remain) -> order closes exact 5
    // -------------------------------------------------------------------------
    function test_Adaptive_04_Short_Order5_ForceClose2_ClosesExact5() public {
        uint128 total = _openShortApprox10(shortTrader1);
        uint128 orderQty = (total * 5) / 10;
        uint128 forceQty = (total * 2) / 10;

        vm.prank(shortTrader1);
        uint256 oid = router.createCloseOrder(
            address(nvda),
            BrokexTypes.OrderType.LIMIT_CLOSE_SHORT,
            orderQty,
            145e18,
            0,
            uint48(block.timestamp + 1 days)
        );

        vm.prank(owner);
        shortManager.forceCloseShort(address(nvda), shortTrader1, forceQty, type(uint128).max, _dl());

        _setNvdaPrice(140e18);
        vm.prank(keeper);
        router.executeOrder(oid, type(uint128).max, _dl());

        BrokexTypes.ShortPosition memory end = shortManager.getPosition(shortTrader1, address(nvda));
        assertEq(end.sharesOwed, total - forceQty - orderQty);
        assertEq(end.reservedCloseShares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 5: SL LONG and TP LONG after partial reduction
    // -------------------------------------------------------------------------
    function test_Adaptive_05_StopLossAndTakeProfit_Long_AfterPartialReduction() public {
        // SL LONG
        uint128 total1 = _openLongApprox10(trader1);
        uint128 slQty = (total1 * 6) / 10;
        vm.prank(trader1);
        uint256 slId = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.STOP_LOSS_LONG, slQty, 140e18, 200, uint48(block.timestamp + 1 days)
        );
        // Operator force-closes 70% -> 30% remain (< slQty 60%)
        vm.prank(operator);
        longManager.forceCloseLong(address(nvda), trader1, (total1 * 7) / 10, 1, _dl());

        _setNvdaPrice(135e18);
        vm.prank(keeper);
        router.executeOrder(slId, 0, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);

        // TP LONG
        _setNvdaPrice(150e18);
        uint128 total2 = _openLongApprox10(trader2);
        uint128 tpQty = (total2 * 6) / 10;
        vm.prank(trader2);
        uint256 tpId = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.TAKE_PROFIT_LONG, tpQty, 165e18, 200, uint48(block.timestamp + 1 days)
        );
        vm.prank(operator);
        longManager.forceCloseLong(address(nvda), trader2, (total2 * 7) / 10, 1, _dl());

        _setNvdaPrice(170e18);
        vm.prank(keeper);
        router.executeOrder(tpId, 0, _dl());
        assertEq(longManager.getPosition(trader2, address(nvda)).shares, 0);
        assertEq(longManager.getPosition(trader2, address(nvda)).reservedCloseShares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 6: SL SHORT and TP SHORT after partial reduction
    // -------------------------------------------------------------------------
    function test_Adaptive_06_StopLossAndTakeProfit_Short_AfterPartialReduction() public {
        // SL SHORT
        uint128 total1 = _openShortApprox10(shortTrader1);
        uint128 slQty = (total1 * 6) / 10;
        vm.prank(shortTrader1);
        uint256 slId = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.STOP_LOSS_SHORT, slQty, 165e18, 200, uint48(block.timestamp + 1 days)
        );
        vm.prank(operator);
        shortManager.forceCloseShort(address(nvda), shortTrader1, (total1 * 7) / 10, type(uint128).max, _dl());

        _setNvdaPrice(170e18);
        vm.prank(keeper);
        router.executeOrder(slId, 0, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).reservedCloseShares, 0);

        // TP SHORT
        _setNvdaPrice(150e18);
        vm.prank(shortTrader2);
        uint128 total2 = router.openShort(address(nvda), 755e6, 20_000, type(uint128).max, _dl());
        uint128 tpQty = (total2 * 6) / 10;
        vm.prank(shortTrader2);
        uint256 tpId = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.TAKE_PROFIT_SHORT, tpQty, 135e18, 200, uint48(block.timestamp + 1 days)
        );
        vm.prank(operator);
        shortManager.forceCloseShort(address(nvda), shortTrader2, (total2 * 7) / 10, type(uint128).max, _dl());

        _setNvdaPrice(130e18);
        vm.prank(keeper);
        router.executeOrder(tpId, 0, _dl());
        assertEq(shortManager.getPosition(shortTrader2, address(nvda)).sharesOwed, 0);
        assertEq(shortManager.getPosition(shortTrader2, address(nvda)).reservedCloseShares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 7: Position totally closed before trigger -> cleaned up WITHOUT revert, BEFORE oracle checks
    // -------------------------------------------------------------------------
    function test_Adaptive_07_EmptyPosition_CleanedWithoutRevert_BeforeOracles() public {
        uint128 total = _openLongApprox10(trader1);
        vm.prank(trader1);
        uint256 slId = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.STOP_LOSS_LONG, total / 2, 120e18, 200, uint48(block.timestamp + 1 days)
        );

        // Force-close 100% of position
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, total, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);

        // Even if TWAP is unavailable AND price ($150) has NOT hit SL ($120), cleanup runs FIRST without revert!
        nvdaPool.setTwapAvailable(false);

        vm.expectEmit(true, true, true, true, address(router));
        emit BrokexRouter.CloseOrderCleaned(
            slId, trader1, address(nvda), BrokexTypes.OrderType.STOP_LOSS_LONG, total / 2
        );

        vm.prank(keeper);
        router.executeOrder(slId, 0, _dl());

        (, , , , , , , , , bool active) = router.orders(slId);
        assertFalse(active);
    }

    // -------------------------------------------------------------------------
    // Test 8: Multiple simultaneous close orders on a reduced position
    // -------------------------------------------------------------------------
    function test_Adaptive_08_MultipleSimultaneousCloseOrders_OnReducedPosition() public {
        uint128 total = _openLongApprox10(trader1);
        uint128 qtyA = (total * 4) / 10;
        uint128 qtyB = (total * 4) / 10;

        vm.startPrank(trader1);
        uint256 oidA = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, qtyA, 155e18, 0, uint48(block.timestamp + 1 days)
        );
        uint256 oidB = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, qtyB, 155e18, 0, uint48(block.timestamp + 1 days)
        );
        vm.stopPrank();
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, qtyA + qtyB);

        // Force-close 50% -> 50% remain (enough for A = 40% + partial B = 10%)
        uint128 forceQty = (total * 5) / 10;
        uint128 remAfterForce = total - forceQty;
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, forceQty, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, remAfterForce);

        _setNvdaPrice(160e18);

        // Order A closes its full 40%
        vm.prank(keeper);
        router.executeOrder(oidA, 1, _dl());
        uint128 remAfterA = remAfterForce - qtyA;
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, remAfterA);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, remAfterA);

        // Order B adapts and closes the exact remaining 10%
        vm.prank(keeper);
        router.executeOrder(oidB, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 9: Position fully liquidated -> zero residual reservation & clean order deactivation
    // -------------------------------------------------------------------------
    function test_Adaptive_09_FullLiquidation_ZeroResidualReservation() public {
        uint128 total = _openLongApprox10(trader1);
        vm.prank(trader1);
        uint256 oid = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.TAKE_PROFIT_LONG, total, 180e18, 200, uint48(block.timestamp + 1 days)
        );

        // Crash price to $85 -> full liquidation
        _setNvdaPrice(85e18);
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, 0, 1, _dl());

        BrokexTypes.LongPosition memory p = longManager.getPosition(trader1, address(nvda));
        assertEq(p.shares, 0);
        assertEq(p.reservedCloseShares, 0);

        // Trader opens a NEW long on same asset (new epoch) -> old TP order must NOT close the new position!
        _setNvdaPrice(185e18);
        vm.prank(trader1);
        uint128 newShares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        vm.prank(keeper);
        router.executeOrder(oid, 0, _dl());

        // Old order was cleaned (stale epoch), NEW position 100% untouched!
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, newShares);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);
        (, , , , , , , , , bool active) = router.orders(oid);
        assertFalse(active);
    }

    // Extra: Partial liquidation also triggers adaptive close order reduction cleanly
    function test_Adaptive_09b_PartialLiquidation_OrderAdaptsToRemainingShares() public {
        uint128 total = _openLongApprox10(trader1);
        uint128 orderQty = (total * 5) / 10;

        vm.prank(trader1);
        uint256 oid = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.STOP_LOSS_LONG, orderQty, 120e18, 200, uint48(block.timestamp + 1 days)
        );

        // Crash to $85 -> Keeper partially liquidates 70% -> 30% remain (< orderQty 50%)
        _setNvdaPrice(85e18);
        uint128 liqQty = (total * 7) / 10;
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, liqQty, 1, _dl());

        uint128 rem = total - liqQty;
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, rem);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, rem);

        // Keeper triggers SL order -> adapts to remaining 30% and closes cleanly!
        vm.prank(keeper);
        router.executeOrder(oid, 0, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 10 & 11: PendingLongClose auto-reduced after partial forced close + executed after short recall
    // -------------------------------------------------------------------------
    function test_Adaptive_10_11_PendingLongClose_AutoReduced_AndExecutedAfterRecall() public {
        // Trader1 opens ~10 shares long
        uint128 totalLong = _openLongApprox10(trader1);

        // ShortTrader1 borrows ~45% of totalLong (~4.5 shares) -> freeShares ~5.5 shares
        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 340e6, 20_000, type(uint128).max, _dl());
        assertGt(shortShares, (totalLong * 4) / 10);

        // Trader1 requests PendingLongClose for 7 shares (> ~5.5 freeShares -> recall needed!)
        uint128 pendQty = (totalLong * 7) / 10;
        // Set minUsdcOut = $140/share for pendQty
        uint128 initialMinOut = uint128(Math.mulDiv(pendQty, 140e6, 1e8));
        uint48 reqDl = uint48(block.timestamp + 1 hours);

        vm.prank(trader1);
        router.requestLongClose(address(nvda), pendQty, initialMinOut, reqDl);
        assertEq(longManager.pendingRecallShares(address(nvda)), pendQty);

        // Owner force-closes 5 shares (using currently free shares ~5.5) -> remaining long shares = totalLong - 5
        uint128 forceQty = (totalLong * 5) / 10;
        uint128 expectedRem = totalLong - forceQty; // ~5 shares (< pendQty 7!)
        uint128 expectedNewMinOut = uint128(Math.mulDiv(initialMinOut, expectedRem, pendQty));

        vm.expectEmit(true, true, false, true, address(longManager));
        emit LongManager.PendingLongCloseAdjusted(trader1, address(nvda), pendQty, expectedRem, expectedNewMinOut);

        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, forceQty, 1, _dl());

        // Verify PendingLongClose was automatically reduced to expectedRem, pendingRecallShares & reservedCloseShares updated!
        (uint128 pShares, uint128 pMinOut, uint48 pDl) = longManager.pendingCloses(trader1, address(nvda));
        assertEq(pShares, expectedRem);
        assertEq(pMinOut, expectedNewMinOut);
        assertEq(pDl, reqDl);
        assertEq(longManager.pendingRecallShares(address(nvda)), expectedRem);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, expectedRem);

        // Recall deficit still exists because shortShares (~4.5) > remaining freeShares (~0.5)
        uint256 deficit = longManager.recallDeficit(address(nvda));
        assertGt(deficit, 0);

        // Keeper recalls exact deficit from shortTrader1
        vm.prank(keeper);
        longManager.recallShort(address(nvda), shortTrader1, uint128(deficit), type(uint128).max, _dl());
        assertEq(longManager.recallDeficit(address(nvda)), 0);

        // Keeper executes adjusted PendingLongClose -> closes exact expectedRem shares with scaled minUsdcOut!
        vm.prank(keeper);
        longManager.executePendingLongClose(address(nvda), trader1, _dl());

        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);
        assertEq(longManager.pendingRecallShares(address(nvda)), 0);
        (uint128 pAfter,,) = longManager.pendingCloses(trader1, address(nvda));
        assertEq(pAfter, 0);
    }

    // -------------------------------------------------------------------------
    // Test 12: Slippage limits accurately recalculated proportionally on BOTH Long & Short
    // -------------------------------------------------------------------------
    function test_Adaptive_12_SlippageLimitsRecalculated_LongAndShort() public {
        // --- LONG: 10 shares, order of 5, forced close of 7 -> 3 remain ---
        uint128 totalLong = _openLongApprox10(trader1);
        uint128 orderQty = (totalLong * 5) / 10;
        uint128 forceQty = (totalLong * 7) / 10;

        vm.prank(trader1);
        uint256 longOid = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, orderQty, 155e18, 0, uint48(block.timestamp + 1 days)
        );
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, forceQty, 1, _dl());

        // Price = $160. Keeper passes slippageBound computed for 5 shares at $165/share -> scaled bound is $165/share -> MUST REVERT SlippageExceeded!
        _setNvdaPrice(160e18);
        uint128 tooHighBoundFor5 = uint128(Math.mulDiv(orderQty, 165e6, 1e8));
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.executeOrder(longOid, tooHighBoundFor5, _dl());

        // Keeper passes slippageBound computed for 5 shares at $159/share (~$795) -> scaled to 3 shares (~$477) -> SUCCEEDS (whereas unscaled $795 would have falsely reverted!)
        uint128 fairBoundFor5 = uint128(Math.mulDiv(orderQty, 159e6, 1e8));
        vm.prank(keeper);
        router.executeOrder(longOid, fairBoundFor5, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);

        // --- SHORT: 10 shares, order of 5, forced close of 7 -> 3 remain ---
        _setNvdaPrice(150e18);
        uint128 totalShort = _openShortApprox10(shortTrader1);
        uint128 sOrderQty = (totalShort * 5) / 10;
        uint128 sForceQty = (totalShort * 7) / 10;

        vm.prank(shortTrader1);
        uint256 shortOid = router.createCloseOrder(
            address(nvda),
            BrokexTypes.OrderType.LIMIT_CLOSE_SHORT,
            sOrderQty,
            145e18,
            0,
            uint48(block.timestamp + 1 days)
        );
        vm.prank(owner);
        shortManager.forceCloseShort(address(nvda), shortTrader1, sForceQty, type(uint128).max, _dl());

        // Price = $140. Keeper passes maxUsdcIn computed for 5 shares at $138/share (~$690).
        // WITHOUT scaling, $690 would have ALLOWED buying 3 shares at $140 ($420 <= $690)!
        // WITH scaling, maxUsdcIn scales to 3 * $138 = $414 < $420 -> MUST REVERT SlippageExceeded!
        _setNvdaPrice(140e18);
        uint128 tightMaxFor5 = uint128(Math.mulDiv(sOrderQty, 138e6, 1e8));
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.executeOrder(shortOid, tightMaxFor5, _dl());

        // Keeper passes maxUsdcIn computed for 5 shares at $141/share (~$705) -> scaled to 3 * $141 = $423 >= $420 -> SUCCEEDS!
        uint128 fairMaxFor5 = uint128(Math.mulDiv(sOrderQty, 141e6, 1e8));
        vm.prank(keeper);
        router.executeOrder(shortOid, fairMaxFor5, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
    }

    // -------------------------------------------------------------------------
    // Test 13: No double-close possible across any sequence of orders
    // -------------------------------------------------------------------------
    function test_Adaptive_13_NoDoubleClosePossible() public {
        uint128 total = _openLongApprox10(trader1);
        uint128 half = total / 2;

        vm.startPrank(trader1);
        uint256 oid1 = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, half, 155e18, 0, uint48(block.timestamp + 1 days)
        );
        uint256 oid2 = router.createCloseOrder(
            address(nvda),
            BrokexTypes.OrderType.LIMIT_CLOSE_LONG,
            total - half,
            155e18,
            0,
            uint48(block.timestamp + 1 days)
        );
        vm.stopPrank();

        // Force-close 70% -> only 30% remain
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, (total * 7) / 10, 1, _dl());

        _setNvdaPrice(160e18);
        uint256 balBeforeOid1 = usdc.balanceOf(trader1);
        vm.prank(keeper);
        router.executeOrder(oid1, 1, _dl());
        uint256 balAfterOid1 = usdc.balanceOf(trader1);
        assertGt(balAfterOid1, balBeforeOid1);
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);

        // Re-executing oid1 reverts OrderNotActive
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderNotActive.selector);
        router.executeOrder(oid1, 1, _dl());

        // Executing oid2 cleans it WITHOUT closing anything or transferring extra USDC
        vm.prank(keeper);
        router.executeOrder(oid2, 1, _dl());
        assertEq(usdc.balanceOf(trader1), balAfterOid1);
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
    }

    // -------------------------------------------------------------------------
    // Test 14: Open orders (LIMIT_OPEN_LONG & LIMIT_OPEN_SHORT) remain completely unaffected
    // -------------------------------------------------------------------------
    function test_Adaptive_14_OpenOrdersUnaffected() public {
        vm.prank(trader1);
        uint256 openLongId = router.createLimitOpenOrder(
            address(nvda), true, 1_000e6, 20_000, 145e18, uint48(block.timestamp + 1 days)
        );

        // Condition not met at $150 -> still reverts OrderConditionNotMet
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderConditionNotMet.selector);
        router.executeOrder(openLongId, 1, _dl());

        _setNvdaPrice(144e18);
        vm.prank(keeper);
        router.executeOrder(openLongId, 1, _dl());
        assertGt(longManager.getPosition(trader1, address(nvda)).shares, 0);

        // Limit open short
        vm.prank(shortTrader1);
        uint256 openShortId = router.createLimitOpenOrder(
            address(nvda), false, 300e6, 20_000, 155e18, uint48(block.timestamp + 1 days)
        );
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderConditionNotMet.selector);
        router.executeOrder(openShortId, type(uint128).max, _dl());

        _setNvdaPrice(156e18);
        vm.prank(keeper);
        router.executeOrder(openShortId, type(uint128).max, _dl());
        assertGt(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
    }
}
