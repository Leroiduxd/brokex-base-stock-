// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "../test/BaseTest.sol";
import {CallbackSpooferAttacker, AtomicFlashStyleAttacker} from "./MaliciousAttackers.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title BrokexAdversarialManagersTest
/// @notice Category B (LongManager), C (ShortManager), E (BrokexRegistry), and Cross-Contract attacks.
contract BrokexAdversarialManagersTest is BaseTest {
    address internal attacker = makeAddr("mgr_attacker");
    CallbackSpooferAttacker internal spoofer;

    function setUp() public override {
        super.setUp();
        _fundAndApprove(attacker, 1_000_000e6, address(router));
        spoofer = new CallbackSpooferAttacker(
            address(longManager), address(shortManager), address(vault), address(router), address(usdc)
        );
        _fundAndApprove(address(spoofer), 500_000e6, address(router));
    }

    // -------------------------------------------------------------------------
    // 1. Callback Spoofing & Unauthorized Direct Entrypoints
    // -------------------------------------------------------------------------
    function test_Attack_CallbackSpoofing_LongAndShort() public {
        vm.expectRevert(BrokexTypes.InvalidCallback.selector);
        spoofer.spoofLongCallback();

        vm.expectRevert(BrokexTypes.InvalidCallback.selector);
        spoofer.spoofShortCallback();
    }

    function test_Attack_UnauthorizedDirectManagerAndVaultCalls() public {
        usdc.mint(address(this), 1_000e6);
        usdc.approve(address(spoofer), 1_000e6);

        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        spoofer.tryDirectBorrowFromVault(1_000e6);

        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        spoofer.tryDirectShortBackstop(address(nvda), 1e8, 100e6);

        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        spoofer.tryDirectCoverShortDeficit(100e6);

        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        spoofer.tryDirectLongOpen(address(nvda), 100e6);

        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        spoofer.tryDirectShortOpen(address(nvda), 100e6);

        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.Unauthorized.selector);
        longManager.returnSharesFromShort(address(nvda), 1);
    }

    // -------------------------------------------------------------------------
    // 2. Registry Access Control & Ownable2Step Hijack Attempts
    // -------------------------------------------------------------------------
    function test_Attack_Registry_AccessControlAndOwnershipHijack() public {
        vm.startPrank(attacker);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setOperator(attacker);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setAssetMaxLiquidationSlippage(address(nvda), 5000);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.setGlobalAaveEnabled(true);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.transferOwnership(attacker);

        vm.stopPrank();

        // Owner initiates 2-step transfer to trader1; attacker tries to acceptOwnership -> MUST revert
        vm.prank(owner);
        registry.transferOwnership(trader1);

        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        registry.acceptOwnership();
    }

    // -------------------------------------------------------------------------
    // 3. Atomic Long+Short Round-Trip in Same Block (No Arbitrage / Fee Bypass)
    // -------------------------------------------------------------------------
    function test_Attack_CrossContract_AtomicLongShortRoundTrip() public {
        AtomicFlashStyleAttacker bot = new AtomicFlashStyleAttacker(
            address(vault), address(router), address(longManager), address(shortManager), address(usdc)
        );
        usdc.mint(address(bot), 500_000e6);

        uint256 gain = bot.atomicLongShortRoundTrip(address(nvda), 20_000e6, 5_000e6);
        assertEq(gain, 0, "VULN: Atomic Long+Short round trip extracted profit!");
    }

    // -------------------------------------------------------------------------
    // 4. ShortManager: Partial Close Cannot Trigger Vault Backstop
    // -------------------------------------------------------------------------
    function test_Attack_Short_PartialCloseCannotDrainBackstop() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 20_000e6, 20_000, 1, _dl());

        vm.prank(attacker);
        uint128 shortShares = router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());

        // Price surges 3.5x -> even 50% buyback (~7,000 USDC) exceeds total collateral (~5,996 USDC)
        _setNvdaPrice(525e18);

        // Attacker tries to close 50% of short (partial close) expecting Vault backstop -> MUST revert
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.BackstopInsufficient.selector);
        router.closeShort(address(nvda), shortShares / 2, type(uint128).max, _dl());
    }

    // -------------------------------------------------------------------------
    // 5. ShortManager: ClaimRevenue Cannot Touch Trader Collateral Principal
    // -------------------------------------------------------------------------
    function test_Attack_Short_ClaimRevenueProtectsPrincipal() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 20_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 5_000e6, 20_000, type(uint128).max, _dl());

        uint256 colBefore = shortManager.totalShortCollateralUsdc();
        uint256 claimable = shortManager.claimableBrokexRevenue();

        // Owner claims revenue; remaining balance + Aave MUST still >= totalShortCollateralUsdc
        vm.prank(owner);
        shortManager.claimRevenue();

        assertGe(
            usdc.balanceOf(address(shortManager)) + shortManager.aaveSuppliedAssets(),
            colBefore,
            "VULN: claimRevenue touched trader short principal!"
        );
        assertEq(usdc.balanceOf(treasury), claimable);

        // Second claim immediately -> NothingToClaim
        vm.prank(owner);
        vm.expectRevert(BrokexTypes.NothingToClaim.selector);
        shortManager.claimRevenue();
    }

    // -------------------------------------------------------------------------
    // 6. LongManager: Double Liquidation & Post-Liquidation Close Blocked
    // -------------------------------------------------------------------------
    function test_Attack_Long_DoubleLiquidationBlocked() public {
        vm.prank(attacker);
        uint128 sh = router.openLong(address(nvda), 1_000e6, 20_000, 1, _dl());

        _setNvdaPrice(80e18); // LTV = 50% / (80/150) = 93.75% > 85% -> unhealthy

        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), attacker, 0, 1, _dl());

        // Second liquidation attempt -> MUST revert
        vm.prank(keeper);
        vm.expectRevert(BrokexTypes.NotLiquidatable.selector);
        longManager.liquidateLong(address(nvda), attacker, 0, 1, _dl());

        // Trader close attempt -> MUST revert
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.InsufficientPosition.selector);
        router.closeLong(address(nvda), sh, 1, _dl());
    }

    // -------------------------------------------------------------------------
    // 7. Short Recall Griefing: Cannot Recall Victim Short Without Locking Own Long
    // -------------------------------------------------------------------------
    function test_Attack_ShortRecall_CannotGriefWithoutRealPendingClose() public {
        vm.prank(trader1);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());

        vm.prank(shortTrader1);
        router.openShort(address(nvda), 2_000e6, 20_000, type(uint128).max, _dl());

        // Attacker tries to recall shortTrader1 without any pending long close -> MUST revert
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.NoRecallNeeded.selector);
        longManager.recallShort(address(nvda), shortTrader1, 1e8, 0, _dl());
    }

    // -------------------------------------------------------------------------
    // 8. BRX-01: Voluntary Close Cannot Drain LP Backstop or Create Bad Debt
    // -------------------------------------------------------------------------
    function test_Attack_BRX01_VoluntaryCloseCannotSocializeLossOntoLPs() public {
        // Setup healthy long + short inventory
        vm.prank(trader1);
        uint128 longSh = router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());
        vm.prank(shortTrader1);
        uint128 shortSh = router.openShort(address(nvda), 1_000e6, 20_000, type(uint128).max, _dl());

        // Simulate stale Chainlink (e.g. weekend / overnight > 24h) so verifySwapExecution is bypassed
        vm.warp(block.timestamp + 25 hours);
        uint256 navBefore = vault.totalAssets();

        // A) Short flash-loan spot manipulation to 30x (TWAP stays $150 -> position healthy at TWAP)
        nvdaPool.setSpotPrice18(4_500e18);
        assertFalse(shortManager.getShortHealth(shortTrader1, address(nvda)).liquidatable);

        vm.prank(shortTrader1);
        vm.expectRevert(BrokexTypes.BackstopInsufficient.selector);
        router.closeShort(address(nvda), shortSh, type(uint128).max, _dl());
        assertEq(vault.totalAssets(), navBefore, "Vault NAV untouched by short voluntary close attack");

        // B) Long flash-loan spot manipulation to -70% (TWAP stays $150 -> position healthy at TWAP)
        // Close only free (unborrowed) shares so the check reaches BRX-01 instead of InsufficientFreeShares
        nvdaPool.setSpotPrice18(45e18);
        assertFalse(longManager.getLongHealth(trader1, address(nvda)).liquidatable);

        uint128 freeLongSh = longSh - shortSh;
        vm.prank(trader1);
        vm.expectRevert(BrokexTypes.SlippageExceeded.selector);
        router.closeLong(address(nvda), freeLongSh, 0, _dl());
        assertEq(vault.totalAssets(), navBefore, "Vault NAV untouched by long voluntary close attack");

        // C) Genuine market crash (both spot & TWAP crash) -> liquidation of free shares still settles cleanly!
        nvdaPool.setPrice18(60e18);
        assertTrue(longManager.getLongHealth(trader1, address(nvda)).liquidatable);
        vm.prank(keeper);
        longManager.liquidateLong(address(nvda), trader1, freeLongSh, 1, _dl());
        assertEq(longManager.getPosition(trader1, address(nvda)).shares, shortSh);
    }
}
