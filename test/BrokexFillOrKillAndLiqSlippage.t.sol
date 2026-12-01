// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {BaseTest} from "./BaseTest.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @notice Tests for Fill-or-Kill swap delta enforcement and per-asset maxLiquidationSlippageBps
///         on permissionless liquidations and recalls (while keeping Owner/Operator forceClose unrestricted).
contract BrokexFillOrKillAndLiqSlippageTest is BaseTest {
    // -------------------------------------------------------------------------
    // 1. Fill or Kill (Exact Input in LongManager & Exact Output in ShortManager)
    // -------------------------------------------------------------------------

    function test_FillOrKill_LongOpenAndClose_RevertOnPartialFill() public {
        // Simulate partial fill (80% of amountIn consumed) on Long Open -> MUST REVERT
        nvdaPool.setFillRatioBps(8000);
        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Restore full fill, open long cleanly
        nvdaPool.setFillRatioBps(10_000);
        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Simulate partial fill on Long Close -> MUST REVERT
        nvdaPool.setFillRatioBps(8000);
        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.closeLong(address(nvda), shares, 1, _dl());

        // Restore full fill -> closes cleanly
        nvdaPool.setFillRatioBps(10_000);
        vm.prank(trader1);
        router.closeLong(address(nvda), shares, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
    }

    function test_FillOrKill_ShortOpenAndClose_RevertOnPartialOutput() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        // Simulate partial Exact Output (80% of requested USDC delivered) on Short Open -> MUST REVERT
        nvdaPool.setFillRatioBps(8000);
        vm.prank(shortTrader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.openShort(address(nvda), 500e6, 20_000, type(uint128).max, _dl());

        // Restore full fill, open short cleanly
        nvdaPool.setFillRatioBps(10_000);
        vm.prank(shortTrader1);
        uint128 borrowed = router.openShort(address(nvda), 500e6, 20_000, type(uint128).max, _dl());

        // Simulate partial Exact Output (80% of requested shares delivered) on Short Close -> MUST REVERT
        nvdaPool.setFillRatioBps(8000);
        vm.prank(shortTrader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.closeShort(address(nvda), borrowed, type(uint128).max, _dl());

        // Restore full fill -> closes cleanly and returns exact shares
        nvdaPool.setFillRatioBps(10_000);
        vm.prank(shortTrader1);
        router.closeShort(address(nvda), borrowed, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
    }

    // -------------------------------------------------------------------------
    // 2. Public Liquidation & Recall Slippage Protection (maxLiquidationSlippageBps)
    // -------------------------------------------------------------------------

    function test_PublicLiquidationLong_EnforcesMaxLiquidationSlippageBps() public {
        // Configure strict 3% max liquidation slippage
        vm.prank(owner);
        registry.setAssetMaxLiquidationSlippage(address(nvda), 300);

        vm.prank(trader1);
        uint128 shares = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        // Risk price (TWAP + CL) drops to $85 -> position is liquidatable
        _setNvdaPrice(85e18);
        assertTrue(longManager.getLongHealth(trader1, address(nvda)).liquidatable);

        // Spot sandwiched down to $78 (-8.2% vs $85 TWAP > 3% cap):
        // Even if Keeper passes permissive minUsdcOut = 0, MUST REVERT SlippageExceeded!
        nvdaPool.setSpotPrice18(78e18);
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        longManager.liquidateLong(address(nvda), trader1, 0, 0, _dl());

        // Spot recovers to $83 (-2.35% <= 3% cap):
        nvdaPool.setSpotPrice18(83e18);

        // Keeper passes a STRICTER bound ($84/share) -> honored, reverts SlippageExceeded
        uint128 stricterMin = uint128(Math.mulDiv(shares, 84e6, 1e8));
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        longManager.liquidateLong(address(nvda), trader1, 0, stricterMin, _dl());

        // Keeper passes permissive bound (0) while spot is within 3% -> SUCCEEDS using protocol floor!
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, 0, 0, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
    }

    function test_PublicLiquidationShort_EnforcesMaxLiquidationSlippageBps() public {
        vm.prank(owner);
        registry.setAssetMaxLiquidationSlippage(address(nvda), 300); // 3%

        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        uint128 sharesOwed = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Risk price rises to $200 -> short is liquidatable
        _setNvdaPrice(200e18);
        assertTrue(shortManager.getShortHealth(shortTrader1, address(nvda)).liquidatable);

        // Spot sandwiched up to $215 (+7.5% > 3% cap):
        // Even with permissive maxUsdcIn = type(uint128).max, MUST REVERT SlippageExceeded!
        nvdaPool.setSpotPrice18(215e18);
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, type(uint128).max, _dl());

        // Spot at $204 (+2% <= 3% cap):
        nvdaPool.setSpotPrice18(204e18);

        // Keeper passes STRICTER maxUsdcIn ($201/share) -> honored, reverts SlippageExceeded
        uint128 stricterMax = uint128(Math.mulDiv(sharesOwed, 201e6, 1e8));
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, stricterMax, _dl());

        // Keeper passes permissive maxUsdcIn while spot is within 3% -> SUCCEEDS!
        vm.prank(keeper);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
    }

    function test_PublicRecallShort_EnforcesMaxLiquidationSlippageBps() public {
        vm.prank(owner);
        registry.setAssetMaxLiquidationSlippage(address(nvda), 300); // 3%

        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 900e6, 20_000, type(uint128).max, _dl());

        vm.prank(trader1);
        router.requestLongClose(address(nvda), longShares, 1, uint48(block.timestamp + 1 hours));

        // Spot sandwiched +7% above $150 TWAP -> recallShort MUST REVERT SlippageExceeded!
        nvdaPool.setSpotPrice18(161e18);
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        longManager.recallShort(address(nvda), shortTrader1, shortShares, type(uint128).max, _dl());

        // Spot within 3% ($153) -> recallShort SUCCEEDS and returns exact physical shares!
        nvdaPool.setSpotPrice18(153e18);
        vm.prank(keeper);
        longManager.recallShort(address(nvda), shortTrader1, shortShares, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
    }

    function test_ForceClose_OwnerAndOperator_UnrestrictedSlippageForEmergency() public {
        vm.prank(owner);
        registry.setAssetMaxLiquidationSlippage(address(nvda), 100); // tight 1% public cap

        vm.prank(trader1);
        uint128 longShares = router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());
        vm.prank(shortTrader1);
        uint128 shortShares = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Spot dislocated +12% above TWAP ($168 vs $150): Operator CAN still emergency force-close short!
        nvdaPool.setSpotPrice18(168e18);
        uint256 shortBalBefore = usdc.balanceOf(shortTrader1);
        vm.prank(operator);
        shortManager.forceCloseShort(address(nvda), shortTrader1, shortShares, type(uint128).max, _dl());
        assertEq(shortManager.getPosition(shortTrader1, address(nvda)).sharesOwed, 0);
        assertEq(longManager.totalBorrowedShares(address(nvda)), 0);
        assertGt(usdc.balanceOf(shortTrader1), shortBalBefore);

        // Spot dislocated -12% below TWAP ($132 vs $150): Owner CAN still emergency force-close long!
        nvdaPool.setSpotPrice18(132e18);
        uint256 longBalBefore = usdc.balanceOf(trader1);
        vm.prank(owner);
        longManager.forceCloseLong(address(nvda), trader1, longShares, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, 0);
        assertEq(longManager.totalLongDebtUsdc(), 0);
        assertGt(usdc.balanceOf(trader1), longBalBefore);
    }
}
