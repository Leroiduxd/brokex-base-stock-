// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./BaseTest.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @title BrokexNavModelTest
/// @notice Validates the authoritative provision-free NAV model:
///         NAV = Idle USDC (excl. unclaimed) + Aave Supplied USDC + Outstanding Long Debt (principal + accrued interest).
///         Covers mandatory Tests A through I.
contract BrokexNavModelTest is BaseTest {
    // -------------------------------------------------------------------------
    // Test A — Basic NAV: $900 idle + $100 Aave + $100 long debt = $1,100
    // -------------------------------------------------------------------------
    function test_NavA_BasicNav_IdleAaveAndLongDebt() public {
        // Withdraw initial 100k LP1 deposit so we start from exact clean $1,100 Vault
        uint256 lp1Sh = vault.balanceOf(lp1);
        vm.prank(lp1);
        vault.redeem(lp1Sh, lp1, lp1);
        assertEq(vault.totalAssets(), 0);

        // LP1 deposits exactly $1,100
        vm.prank(lp1);
        vault.deposit(1_100e6, lp1);
        assertEq(vault.totalAssets(), 1_100e6);

        // Trader1 opens 2x long with $100 margin -> borrows $100 from Vault (idle becomes $1,000 + $0.10 LP fee)
        // Set 0% open fee for exact $900 / $100 / $100 breakdown
        vm.prank(owner);
        registry.setFeeConfig(BrokexTypes.FeeConfig(0, 0, 5000, 5000, 0, 0));

        vm.prank(trader1);
        router.openLong(address(nvda), 100e6, 20_000, 1, _dl());
        assertEq(longManager.totalLongDebtUsdc(), 100e6);
        assertEq(usdc.balanceOf(address(vault)), 1_000e6);

        // Enable Vault Aave with 90% local reserve -> supplies exact $100 to Aave, leaving $900 idle
        vm.startPrank(owner);
        registry.setVaultAaveConfig(BrokexTypes.AaveCompartmentConfig(true, 9000, 8500, 9200, 10e6));
        registry.setGlobalAaveEnabled(true);
        vm.stopPrank();

        vault.rebalanceAave();

        assertEq(usdc.balanceOf(address(vault)), 900e6, "Idle USDC should be $900");
        assertEq(vault.aaveSuppliedAssets(), 100e6, "Aave supplied should be $100");
        assertEq(longManager.totalLongDebtUsdc(), 100e6, "Long debt should be $100");
        assertEq(vault.totalAssets(), 1_100e6, "NAV must equal $900 + $100 + $100 = $1,100");
    }

    // -------------------------------------------------------------------------
    // Test B — Price Independence: Huge stock price swings leave NAV unchanged
    // -------------------------------------------------------------------------
    function test_NavB_PriceIndependence_LargeStockPriceSwings() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 5_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());

        uint256 navAt150 = vault.totalAssets();

        // Crash NVDAc by 80% ($150 -> $30)
        _setNvdaPrice(30e18);
        assertEq(vault.totalAssets(), navAt150, "NAV must not change on stock crash without realization");

        // Spike NVDAc by 500% ($30 -> $750)
        _setNvdaPrice(750e18);
        assertEq(vault.totalAssets(), navAt150, "NAV must not change on stock spike without realization");

        // Liquidation health STILL tracks real risk price!
        _setNvdaPrice(30e18);
        assertTrue(longManager.getLongHealth(trader1, address(nvda)).liquidatable, "Long must be liquidatable at $30");
    }

    // -------------------------------------------------------------------------
    // Test C — Oracle Independence: Broken TWAP & Chainlink never brick NAV/ERC-4626
    // -------------------------------------------------------------------------
    function test_NavC_OracleIndependence_TwapAndChainlinkReverting() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 2_000e6, 20_000, 1, _dl());

        uint256 navBefore = vault.totalAssets();

        // Break BOTH Aerodrome TWAP and Chainlink (stale/invalid)
        nvdaPool.setTwapAvailable(false);
        nvdaFeed.setPrice(0);

        // Vault NAV & ERC-4626 views MUST continue working without calling oracles
        assertEq(vault.totalAssets(), navBefore);
        uint256 sh = vault.convertToShares(1_000e6);
        assertGt(sh, 0);
        assertEq(vault.previewDeposit(1_000e6), sh);

        // Deposits still succeed while oracles are down
        vm.prank(lp2);
        vault.deposit(1_000e6, lp2);
        assertEq(vault.totalAssets(), navBefore + 1_000e6);

        // Trading/liquidation risk checks STILL strictly require working oracles!
        vm.expectRevert(BrokexTypes.TwapUnavailable.selector);
        longManager.getLongHealth(trader1, address(nvda));
    }

    // -------------------------------------------------------------------------
    // Test D — Partial Debt Repayment (Borrow $100, Repay $80 -> Exact $20 NAV Drop)
    // -------------------------------------------------------------------------
    function test_NavD_PartialDebtRepayment_RealizedBadDebtExactLoss() public {
        // Zero fees for exact $100 / $80 / $20 arithmetic
        vm.prank(owner);
        registry.setFeeConfig(BrokexTypes.FeeConfig(0, 0, 5000, 5000, 0, 0));
        nvdaPool.setFee(0);

        // Reset Vault to exact $1,000
        uint256 lp1Sh = vault.balanceOf(lp1);
        vm.prank(lp1);
        vault.redeem(lp1Sh, lp1, lp1);
        vm.prank(lp1);
        vault.deposit(1_000e6, lp1);

        // Trader1 borrows $100 at 2x ($200 position = 1.33333333 shares @ $150)
        vm.prank(trader1);
        router.openLong(address(nvda), 100e6, 20_000, 1, _dl());
        assertEq(usdc.balanceOf(address(vault)), 900e6);
        assertEq(longManager.totalLongDebtUsdc(), 100e6);
        assertEq(vault.totalAssets(), 1_000e6);

        // Crash price to $60 -> $200 * (60/150) = $80 proceeds -> $80 repaid, $20 bad debt
        _setNvdaPrice(60e18);

        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, 0, 1, _dl());

        assertEq(longManager.totalLongDebtUsdc(), 0, "Entire $100 debt must be cleared");
        uint256 recovered = usdc.balanceOf(address(vault)) - 900e6;
        uint256 shortfall = 100e6 - recovered;
        assertApproxEqAbs(usdc.balanceOf(address(vault)), 980e6, 2, "Vault idle USDC should be ~$980");
        assertApproxEqAbs(vault.totalAssets(), 980e6, 2, "NAV must drop by exact $20 to ~$980 (no double deduction)");
        assertEq(1_000e6 - vault.totalAssets(), shortfall);
    }

    // -------------------------------------------------------------------------
    // Test E — Interest Accounting: Accrued interest reflected in NAV
    // -------------------------------------------------------------------------
    function test_NavE_InterestAccounting_AccruedInterestInNav() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());

        uint256 nav0 = vault.totalAssets();
        uint256 debt0 = longManager.totalLongDebtUsdc();

        vm.warp(block.timestamp + 30 days);
        uint256 debt1 = longManager.totalLongDebtUsdc();
        assertGt(debt1, debt0);
        assertEq(vault.totalAssets(), nav0 + (debt1 - debt0));
    }

    // -------------------------------------------------------------------------
    // Test F — Short Collateral Excluded & Short Backstop Still Works
    // -------------------------------------------------------------------------
    function test_NavF_ShortCollateralExcluded_AndBackstopWorks() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());

        uint256 navBeforeShort = vault.totalAssets();

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());

        // Short collateral (~$5,996) must NEVER be added to Vault NAV
        assertEq(vault.totalAssets(), navBeforeShort);
        assertGt(shortManager.totalShortCollateralUsdc(), 5_900e6);

        // Extreme spike -> short liquidation uses Vault backstop cleanly
        _setNvdaPrice(350e18);
        uint256 vaultUsdcBefore = usdc.balanceOf(address(vault));
        vm.prank(keeper);
        shortManager.liquidateShort(address(nvda), shortTrader1, 0, 0, _dl());

        uint256 backstopPaid = vaultUsdcBefore - usdc.balanceOf(address(vault));
        assertGt(backstopPaid, 0);
        assertEq(vault.totalAssets(), navBeforeShort - backstopPaid);
    }

    // -------------------------------------------------------------------------
    // Test G — Withdrawal Queue: Reserved & Unclaimed Not Double-Counted
    // -------------------------------------------------------------------------
    function test_NavG_WithdrawalQueue_NoDoubleCountOfReservedOrUnclaimed() public {
        uint256 nav0 = vault.totalAssets();
        uint256 lp1Sh = vault.balanceOf(lp1);

        vm.prank(lp1);
        vault.requestRedeem(lp1Sh / 2);

        // Queued shares remain in NAV until processed (not double-counted or prematurely removed)
        assertEq(vault.totalAssets(), nav0);
        assertEq(vault.availableLiquidityForNewLongs(), nav0 - vault.queuedWithdrawalAssets());

        // Process FIFO -> NAV decreases by exact paid USDC
        (, uint256 paid) = vault.processWithdrawals(10);
        assertEq(vault.totalAssets(), nav0 - paid);
    }

    // -------------------------------------------------------------------------
    // Test H — Aave Supplied USDC and Yield Reflected in NAV
    // -------------------------------------------------------------------------
    function test_NavH_AaveSuppliedAndYieldReflectedInNav() public {
        vm.startPrank(owner);
        registry.setVaultAaveConfig(BrokexTypes.AaveCompartmentConfig(true, 2000, 8500, 9200, 100e6));
        registry.setGlobalAaveEnabled(true);
        vm.stopPrank();

        uint256 nav0 = vault.totalAssets();
        vault.rebalanceAave();
        assertEq(vault.totalAssets(), nav0);
        assertEq(vault.aaveSuppliedAssets(), 80_000e6);

        // Simulate $500 Aave yield
        usdc.mint(address(aaveHub), 500e6);
        aaveHub.simulateYield(500e6);

        assertEq(vault.totalAssets(), nav0 + 500e6);
    }

    // -------------------------------------------------------------------------
    // Test I — ERC-4626 Full Flow (Deposit, Mint, Withdraw, Redeem, Share Price, FIFO)
    // -------------------------------------------------------------------------
    function test_NavI_ERC4626_DepositMintRedeemWithdrawAndFifo() public {
        uint256 p0 = vault.convertToAssets(1e9);

        vm.startPrank(lp2);
        uint256 sh1 = vault.deposit(10_000e6, lp2);
        uint256 assetsForMint = vault.mint(5_000e9, lp2);
        assertGt(sh1, 0);
        assertEq(assetsForMint, 5_000e6);
        assertEq(vault.convertToAssets(1e9), p0);

        vault.withdraw(2_000e6, lp2, lp2);
        vault.redeem(3_000e9, lp2, lp2);
        assertEq(vault.convertToAssets(1e9), p0);

        uint256 remSh = vault.balanceOf(lp2);
        vault.requestRedeem(remSh);
        vm.stopPrank();

        (, uint256 fifoPaid) = vault.processWithdrawals(10);
        assertEq(fifoPaid, 10_000e6);
        assertEq(vault.balanceOf(lp2), 0);
        assertEq(vault.totalQueuedShares(), 0);
    }
}
