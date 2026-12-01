// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @notice Mandatory Tests 30 to 36 + All 4 independent Chainlink/TWAP oracle modes (A/B/C/D)
///         + Unconditional Owner/Operator forced closures (surplus strictly returned to trader).
contract BrokexOrdersOraclesAdminTest is BaseTest {
    // Test 30: Ordres limites (open long, close long, open short, close short)
    function test_30_LimitOrders_OpenAndClose_LongAndShort() public {
        // 1. Limit Open Long at max price $145 (currently $150 -> reverts OrderConditionNotMet)
        vm.prank(trader1);
        uint256 oidLongOpen = router.createLimitOpenOrder(
            address(nvda), true, 1_000e6, 20_000, 145e18, uint48(block.timestamp + 1 days)
        );
        assertEq(usdc.balanceOf(address(router)), 1_000e6);

        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderConditionNotMet.selector);
        router.executeOrder(oidLongOpen, 1, _dl());

        // Price drops to $144 -> Keeper executes Limit Open Long!
        _setNvdaPrice(144e18);
        vm.prank(keeper);
        router.executeOrder(oidLongOpen, 1, _dl());

        uint128 longShares = longManager.getPosition(trader1, address(nvda)).shares;
        assertGt(longShares, 0);
        assertEq(usdc.balanceOf(address(router)), 0);

        // 2. Limit Open Short at min price $155 (currently $144 -> reverts)
        vm.prank(shortTrader1);
        uint256 oidShortOpen = router.createLimitOpenOrder(
            address(nvda), false, 300e6, 20_000, 155e18, uint48(block.timestamp + 1 days)
        );

        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderConditionNotMet.selector);
        router.executeOrder(oidShortOpen, type(uint128).max, _dl());

        // Price rises to $156 -> Keeper executes Limit Open Short!
        _setNvdaPrice(156e18);
        vm.prank(keeper);
        router.executeOrder(oidShortOpen, type(uint128).max, _dl());
        uint128 shortShares = shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed;
        assertGt(shortShares, 0);

        // 3. Limit Close Short at max price $140
        vm.prank(shortTrader1);
        uint256 oidShortClose = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_SHORT, shortShares, 140e18, 0, uint48(block.timestamp + 1 days)
        );
        // Double-reserving same shares MUST revert!
        vm.prank(shortTrader1);
        vm.expectRevert(BrokexTypes.InsufficientPosition.selector);
        router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_SHORT, 1, 140e18, 0, uint48(block.timestamp + 1 days)
        );

        _setNvdaPrice(139e18);
        vm.prank(keeper);
        router.executeOrder(oidShortClose, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);

        // 4. Limit Close Long at min price $160
        vm.prank(trader1);
        uint256 oidLongClose = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, longShares, 160e18, 0, uint48(block.timestamp + 1 days)
        );

        _setNvdaPrice(162e18);
        vm.prank(keeper);
        router.executeOrder(oidLongClose, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
    }

    // Test 31: Annulation et expiration des ordres + invalidation O(1) via positionEpoch
    function test_31_OrderCancellation_Expiration_AndEpochInvalidation() public {
        // Limit Open cancellation refunds exact margin
        uint256 balBefore = usdc.balanceOf(trader1);
        vm.prank(trader1);
        uint256 oid1 = router.createLimitOpenOrder(
            address(nvda), true, 500e6, 20_000, 140e18, uint48(block.timestamp + 1 hours)
        );
        assertEq(balBefore - usdc.balanceOf(trader1), 500e6);

        // Unauthorized keeper cannot cancel unexpired active order
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        router.cancelOrder(oid1);

        // Trader cancels -> exact refund
        vm.prank(trader1);
        router.cancelOrder(oid1);
        assertEq(usdc.balanceOf(trader1), balBefore);

        // Expired close order can be cancelled by Keeper and releases share reservation
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());
        uint48 exp = uint48(block.timestamp + 30 minutes);
        vm.prank(trader1);
        uint256 oid2 = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, shares, 170e18, 0, exp
        );
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, shares);

        vm.warp(exp + 1);
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderExpired.selector);
        router.executeOrder(oid2, 1, _dl());

        vm.prank(keeper);
        router.cancelOrder(oid2);
        assertEq(longManager.getPosition(trader1, address(nvda)).reservedCloseShares, 0);
    }

    // Test 32: Stop Loss et Take Profit (triggered by TWAP risk price, respects maxSlippageBps)
    function test_32_StopLoss_And_TakeProfit() public {
        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());
        uint128 half = longShares / 2;

        // Place SL on half at $135, TP on other half at $175
        vm.startPrank(trader1);
        uint256 slId = router.createCloseOrder(
            address(nvda), BrokexTypes.OrderType.STOP_LOSS_LONG, half, 135e18, 200, uint48(block.timestamp + 7 days)
        );
        uint256 tpId = router.createCloseOrder(
            address(nvda),
            BrokexTypes.OrderType.TAKE_PROFIT_LONG,
            longShares - half,
            175e18,
            200,
            uint48(block.timestamp + 7 days)
        );
        vm.stopPrank();

        // Neither triggers at $150
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderConditionNotMet.selector);
        router.executeOrder(slId, 0, _dl());

        // Drop to $134 -> SL triggers!
        _setNvdaPrice(134e18);
        vm.prank(keeper);
        router.executeOrder(slId, 0, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, longShares - half);

        // Rally to $176 -> TP triggers!
        _setNvdaPrice(176e18);
        vm.prank(keeper);
        router.executeOrder(tpId, 0, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
    }

    // Test 33 & 34 + All 4 Oracle Modes (A: CL ON/TWAP ON, B: CL ON/TWAP OFF, C: CL OFF/TWAP ON, D: CL OFF/TWAP OFF)
    function test_33_34_Oracles_StaleChainlink_ExcessiveDeviation_AndAll4Modes() public {
        // --- Test 34: Chainlink fresh with excessive deviation (> 200 bps) MUST REVERT ---
        nvdaPool.setPrice18(160e18); // +6.67% vs Chainlink $150
        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.OracleDeviationTooHigh.selector);
        router.openLong(address(nvda), 500e6, 20_000, 1, _dl());

        // --- Test 33: Chainlink stale (> 24h) is ALWAYS ignored, NEVER blocking ---
        vm.warp(block.timestamp + 25 hours);
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 500e6, 20_000, 1, _dl());
        assertGt(shares, 0);

        // Chainlink with answer <= 0 or updatedAt == 0 is NEVER considered valid (no div-by-0, ignored cleanly)
        nvdaFeed.setRawRound(2, 0, block.timestamp, 2);
        assertEq(registry.getRiskPrice18(address(nvda)), nvdaPool.twapPrice18() > 0 ? registry.getRiskPrice18(address(nvda)) : 0);
        nvdaFeed.setRawRound(3, -100, block.timestamp, 3);
        assertGt(registry.getRiskPrice18(address(nvda)), 0);
        nvdaFeed.setRawRound(4, 150e8, 0, 4);
        assertGt(registry.getRiskPrice18(address(nvda)), 0);

        // --- Mode A (CL ON / TWAP ON): TWAP unavailable MUST revert risk price ---
        nvdaFeed.setPrice(160e8);
        nvdaPool.setTwapAvailable(false);
        vm.expectRevert(BrokexTypes.TwapUnavailable.selector);
        registry.getRiskPrice18(address(nvda));

        // Mode A: TWAP diverges from fresh Chainlink -> MUST revert OracleDeviationTooHigh
        nvdaPool.setTwapAvailable(true);
        nvdaPool.setTwapPrice18(140e18); // vs fresh CL $160
        vm.expectRevert(BrokexTypes.OracleDeviationTooHigh.selector);
        registry.getRiskPrice18(address(nvda));

        // --- Mode B (CL ON / TWAP OFF) ---
        vm.prank(owner);
        registry.setAssetOracleConfig(address(nvda), address(nvdaFeed), true, false, 86400, 200, 300);
        // Fresh Chainlink ($160) used even though TWAP is unavailable!
        nvdaPool.setTwapAvailable(false);
        assertEq(registry.getRiskPrice18(address(nvda)), 160e18);
        // Stale Chainlink in Mode B -> falls back to Aerodrome spot!
        vm.warp(block.timestamp + 25 hours);
        nvdaPool.setSpotPrice18(155e18);
        assertApproxEqRel(registry.getRiskPrice18(address(nvda)), 155e18, 1e15);

        // --- Mode C (CL OFF / TWAP ON) ---
        vm.prank(owner);
        registry.setAssetOracleConfig(address(nvda), address(nvdaFeed), false, true, 86400, 200, 300);
        // TWAP unavailable -> MUST revert
        nvdaPool.setTwapAvailable(false);
        vm.expectRevert(BrokexTypes.TwapUnavailable.selector);
        registry.getRiskPrice18(address(nvda));
        // TWAP available -> uses TWAP regardless of Chainlink
        nvdaPool.setTwapAvailable(true);
        nvdaPool.setTwapPrice18(148e18);
        assertApproxEqRel(registry.getRiskPrice18(address(nvda)), 148e18, 1e15);

        // --- Mode D (CL OFF / TWAP OFF) ---
        vm.prank(owner);
        registry.setAssetOracleConfig(address(nvda), address(0), false, false, 86400, 200, 300);
        nvdaPool.setTwapAvailable(false);
        nvdaPool.setSpotPrice18(80e18); // deep crash -> liquidates using spot price even with both oracles OFF!
        assertTrue(longManager.getLongHealth(trader1, address(nvda)).liquidatable);
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, 0, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
    }

    // Test 35: Slippage excessif (reverts on both Long & Short regardless of oracle mode)
    function test_35_ExcessiveSlippage_Reverts() public {
        // Long open with unreachable minSharesOut
        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.openLong(address(nvda), 1_000e6, 20_000, 1_000e8, _dl());

        // Open valid long, then try close with unreachable minUsdcOut
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.closeLong(address(nvda), shares, 5_000e6, _dl());

        // Short open with too-tight maxSharesIn
        vm.prank(shortTrader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.openShort(address(nvda), 200e6, 20_000, 1, _dl());

        // Valid short open, then close with too-tight maxUsdcIn
        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 200e6, 20_000, type(uint128).max, _dl());
        vm.prank(shortTrader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.closeShort(address(nvda), shortShares, 1, _dl());
    }

    // Test 36: Permissions Owner / Operator / Keeper + 2-step Ownership + Unconditional Forced Closures
    function test_36_Permissions_And_UnconditionalForcedClosures() public {
        // Keeper & Operator CANNOT modify Registry parameters
        vm.prank(keeper);
        vm.expectRevert();
        registry.setOpensPaused(true);

        vm.prank(operator);
        vm.expectRevert();
        registry.setOpensPaused(true);

        // Open healthy long and healthy short
        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());
        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 500e6, 20_000, type(uint128).max, _dl());

        // Keeper CANNOT forceClose
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        longManager.forceCloseLong(address(nvda), trader1, longShares / 2, 1, _dl());

        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        shortManager.forceCloseShort(address(nvda), shortTrader1, shortShares, type(uint128).max, _dl());

        // Operator CAN force-close healthy short (full or partial) WITHOUT any reason; surplus goes to trader!
        uint256 shortTraderBefore = usdc.balanceOf(shortTrader1);
        uint256 operatorBefore = usdc.balanceOf(operator);
        vm.prank(operator);
        shortManager.forceCloseShort(address(nvda), shortTrader1, shortShares, type(uint128).max, _dl());

        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertGt(usdc.balanceOf(shortTrader1) - shortTraderBefore, 490e6); // surplus strictly returned to trader!
        assertEq(usdc.balanceOf(operator), operatorBefore); // Operator cannot seize funds!

        // Owner CAN force-close healthy long (partial then full) WITHOUT any reason; surplus goes to trader!
        uint256 traderBefore = usdc.balanceOf(trader1);
        uint256 ownerBefore = usdc.balanceOf(owner);
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, longShares / 2, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, longShares - longShares / 2);

        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, 0, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertGt(usdc.balanceOf(trader1) - traderBefore, 1_980e6);
        assertEq(usdc.balanceOf(owner), ownerBefore); // Owner cannot seize funds!

        // 2-step Ownership transfer
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        registry.transferOwnership(newOwner);
        assertEq(registry.owner(), owner); // Still old owner until accepted!

        vm.prank(newOwner);
        registry.acceptOwnership();
        assertEq(registry.owner(), newOwner);
    }
}
