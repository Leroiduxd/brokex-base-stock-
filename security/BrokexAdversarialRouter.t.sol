// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "../test/BaseTest.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @title BrokexAdversarialRouterTest
/// @notice Category D (BrokexRouter) + Cross-Contract Order/Epoch/Escrow/Slippage attacks.
contract BrokexAdversarialRouterTest is BaseTest {
    address internal attacker = makeAddr("router_attacker");

    function setUp() public override {
        super.setUp();
        _fundAndApprove(attacker, 500_000e6, address(router));
    }

    // -------------------------------------------------------------------------
    // 1. Order Replay & Cancelled Order Reuse Blocked
    // -------------------------------------------------------------------------
    function test_Attack_Router_DoubleExecutionAndCancelledReuse() public {
        vm.prank(attacker);
        uint256 oid = router.createLimitOpenOrder(address(nvda), true, 500e6, 20_000, 160e18, _dl());

        vm.prank(keeper);
        router.executeOrder(oid, 1, _dl());

        // Replay execution -> MUST revert OrderNotActive
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderNotActive.selector);
        router.executeOrder(oid, 1, _dl());

        // Cancel after execution -> MUST revert OrderNotActive
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.OrderNotActive.selector);
        router.cancelOrder(oid);

        // Create and cancel, then attempt execution -> MUST revert
        vm.prank(attacker);
        uint256 oid2 = router.createLimitOpenOrder(address(nvda), true, 500e6, 20_000, 160e18, _dl());
        vm.prank(attacker);
        router.cancelOrder(oid2);

        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderNotActive.selector);
        router.executeOrder(oid2, 1, _dl());
    }

    // -------------------------------------------------------------------------
    // 2. PositionEpoch Replay: Stale Close Order Cannot Touch Newly Opened Position
    // -------------------------------------------------------------------------
    function test_Attack_Router_StaleEpochCannotCloseNewPosition() public {
        vm.prank(attacker);
        uint128 sh1 = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        vm.prank(attacker);
        uint256 closeOid =
            router.createCloseOrder(address(nvda), BrokexTypes.OrderType.TAKE_PROFIT_LONG, sh1, 140e18, 500, _dl());

        // Owner force-closes position 1 -> positionEpoch increments
        vm.prank(operator);
        longManager.forceCloseLong(address(nvda), attacker, sh1, 1, _dl());

        // Attacker opens brand-new position 2
        vm.prank(attacker);
        uint128 sh2 = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Keeper executes stale order from epoch 1 -> MUST cleanly deactivate WITHOUT touching position 2!
        vm.prank(keeper);
        router.executeOrder(closeOid, 1, _dl());

        assertEq(longManager.getPosition(attacker, address(nvda)).shares, sh2, "VULN: Stale order closed new position!");
        (,,,,,,,,, bool active) = router.orders(closeOid);
        assertFalse(active);
    }

    // -------------------------------------------------------------------------
    // 3. Escrow Theft: Attacker Cannot Cancel or Redirect Victim's Limit Order
    // -------------------------------------------------------------------------
    function test_Attack_Router_EscrowTheftBlocked() public {
        vm.prank(trader1);
        uint256 oid = router.createLimitOpenOrder(address(nvda), true, 2_000e6, 20_000, 155e18, _dl());

        // Attacker tries to cancel victim's active non-expired order -> MUST revert Unauthorized
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        router.cancelOrder(oid);

        // Even if keeper executes it, position goes to trader1, NOT keeper
        vm.prank(keeper);
        router.executeOrder(oid, 1, _dl());
        assertGt(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.getPosition(keeper, address(nvda)).shares, 0);
    }

    // -------------------------------------------------------------------------
    // 4. Malicious Keeper Cannot Bypass SL/TP Slippage or Limit Trigger Price
    // -------------------------------------------------------------------------
    function test_Attack_Router_MaliciousKeeperCannotBypassBounds() public {
        vm.prank(attacker);
        uint128 sh = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Trader sets LIMIT_CLOSE_LONG at trigger = 200e18 while spot is 150e18
        vm.prank(attacker);
        uint256 limOid =
            router.createCloseOrder(address(nvda), BrokexTypes.OrderType.LIMIT_CLOSE_LONG, sh / 2, 200e18, 100, _dl());

        // Malicious keeper tries to force execution at 150e18 with slippageBound = 1 -> MUST revert OrderConditionNotMet
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.OrderConditionNotMet.selector);
        router.executeOrder(limOid, 1, _dl());

        // Trader sets STOP_LOSS_LONG at trigger = 140e18 with maxSlippageBps = 100 (1%)
        vm.prank(attacker);
        uint256 slOid =
            router.createCloseOrder(address(nvda), BrokexTypes.OrderType.STOP_LOSS_LONG, sh / 2, 140e18, 100, _dl());

        // Spot drops to 135e18 while TWAP is 139e18 (<= trigger 140e18, 2.88% > 1% maxSlippageBps)
        nvdaPool.setSpotPrice18(135e18);
        nvdaPool.setTwapPrice18(139e18);
        nvdaFeed.setPrice(139e8);

        // Malicious keeper passes slippageBound = 1 trying to sandwich/under-fill -> MUST revert SlippageExceeded
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.executeOrder(slOid, 1, _dl());
    }
}
