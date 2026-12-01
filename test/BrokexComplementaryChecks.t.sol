// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console2} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SimEngine} from "./sim/SimEngine.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";
import {AerodromeLib} from "../src/libraries/AerodromeLib.sol";

/// @title BrokexComplementaryChecksTest
/// @notice Targeted verification for:
///   1) Fully independent NAV + independent credit provision calculation (without calling totalCreditProvisionUsdc)
///   4) Non-accumulation of Aave 1-wei rounding across 500 consecutive deposit/withdraw/redeposit cycles
///   5) Decomposition of EXT_HIGH_VOL LP price drop into real realized bad debt, short backstop, and provisions
contract BrokexComplementaryChecksTest is SimEngine {
    function test_Check1_FullyIndependentNavAndProvisions() public {
        _initProtocol(1_000e6, 10, 8, true);
        prngState = 5001;
        uint256 maxFullIndepGap = 0;

        for (uint256 step = 0; step < 1000; ++step) {
            _dispatchAction(_rand(100), false, false);

            uint256 indepIdle = usdc.balanceOf(address(vault)) - vault.totalUnclaimedUsdc();
            uint256 indepAave = aaveSpoke.getUserSuppliedAssets(7, address(vault));
            uint256 debtShares = longManager.totalLongDebtShares();
            uint256 idx = longManager.previewLongDebtIndex();
            uint256 indepDebt = debtShares == 0 ? 0 : Math.mulDiv(debtShares, idx, RAY, Math.Rounding.Floor);
            _checkLongAndShortAccounting();
            uint256 indepProv = _lastIndepProvisionUsdc;
            uint256 gross = indepIdle + indepAave + indepDebt;
            uint256 indepNav = gross > indepProv ? gross - indepProv : 0;

            uint256 contractNav = vault.totalAssets();
            uint256 gap = indepNav > contractNav ? indepNav - contractNav : contractNav - indepNav;
            if (gap > maxFullIndepGap) maxFullIndepGap = gap;
            assertEq(gap, 0, "Fully independent NAV mismatch");
        }
        console2.log("CHECK1_MAX_FULLY_INDEP_NAV_GAP:", maxFullIndepGap);
    }

    function test_Check4_Aave1WeiNonAccumulation_500Cycles() public {
        _initProtocol(10_000e6, 2, 2, true);

        // Seed a long position so short borrowing is available
        vm.prank(traders[0]);
        router.openLong(address(assets[0].token), 5_000e6, 20_000, 1, uint48(block.timestamp + 1 hours));

        // Open a short position to seed ShortManager collateral
        vm.prank(traders[1]);
        router.openShort(address(assets[0].token), 2_000e6, 20_000, type(uint128).max, uint48(block.timestamp + 1 hours));

        uint256 maxSmGap = 0;
        for (uint256 i = 0; i < 500; ++i) {
            // Alternate deposits, withdrawals, yield, and re-deposits
            if (i % 3 == 0) {
                vm.prank(traders[1]);
                router.addShortMargin(address(assets[0].token), 100e6);
            }
            if (i % 5 == 0) {
                uint256 sup = aaveHub.totalSuppliedAssets();
                if (sup > 100e6) {
                    usdc.mint(address(aaveHub), 17); // prime odd yield to provoke rounding
                    aaveHub.simulateYield(17);
                }
            }
            shortManager.rebalanceAave();

            if (i % 4 == 0) {
                // Force withdrawal from Aave by temporarily raising localReserveBps
                vm.prank(owner);
                registry.setShortAaveConfig(
                    BrokexTypes.AaveCompartmentConfig({
                        enabled: true,
                        localReserveBps: 9000,
                        maxUtilStopDepositBps: 9500,
                        criticalUtilWithdrawBps: 9800,
                        minDepositUsdc: 10e6
                    })
                );
                shortManager.rebalanceAave();

                vm.prank(owner);
                registry.setShortAaveConfig(
                    BrokexTypes.AaveCompartmentConfig({
                        enabled: true,
                        localReserveBps: 2000,
                        maxUtilStopDepositBps: 8500,
                        criticalUtilWithdrawBps: 9200,
                        minDepositUsdc: 10e6
                    })
                );
                shortManager.rebalanceAave();
            }

            uint256 smTotal = usdc.balanceOf(address(shortManager)) + shortManager.aaveSuppliedAssets();
            uint256 smExpected = shortManager.totalShortCollateralUsdc() + shortManager.claimableBrokexRevenue();
            uint256 gap = smTotal > smExpected ? smTotal - smExpected : smExpected - smTotal;
            if (gap > maxSmGap) maxSmGap = gap;
            assertLe(gap, 1, "Aave 1-wei deficit accumulated > 1 wei!");
        }
        console2.log("CHECK4_MAX_SM_GAP_500_CYCLES:", maxSmGap);
    }

    function test_Check5_HighVolLossDecomposition() public {
        _initProtocol(500e6, 8, 8, true);
        _runSequence(9003, 3000, true, false, false, "EXT_HIGH_VOL");

        uint256 longBadDebt = vault.cumulativeRealizedLongBadDebt();
        uint256 shortBackstop = vault.cumulativeRealizedShortBackstop();
        uint256 creditProv = longManager.totalCreditProvisionUsdc();
        uint256 finalNav = vault.totalAssets();
        uint256 finalLp = _lpPriceWad();

        console2.log("CHECK5_REALIZED_LONG_BAD_DEBT_USDC:", longBadDebt);
        console2.log("CHECK5_REALIZED_SHORT_BACKSTOP_USDC:", shortBackstop);
        console2.log("CHECK5_ACTIVE_CREDIT_PROVISION_USDC:", creditProv);
        console2.log("CHECK5_FINAL_NAV_USDC:", finalNav);
        console2.log("CHECK5_FINAL_LP_PRICE_WAD:", finalLp);

        assertEq(stats.invariantViolations, 0);
        assertEq(stats.maxNavGap, 0);
        assertGt(longBadDebt + shortBackstop, 0, "Expected real economic bad-debt/backstop losses in HIGH_VOL");
    }
}
