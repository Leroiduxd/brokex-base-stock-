// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "../test/BaseTest.sol";
import {AtomicFlashStyleAttacker} from "./MaliciousAttackers.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @title BrokexAdversarialVaultTest
/// @notice Category A + Historical ERC-4626 / Hundred Finance / Euler / Mango / Cream exploits against BrokexVault.
contract BrokexAdversarialVaultTest is BaseTest {
    address internal attacker = makeAddr("vault_attacker");
    address internal victim = makeAddr("vault_victim");

    function setUp() public override {
        super.setUp();
        _fundAndApprove(attacker, 5_000_000e6, address(vault));
        _fundAndApprove(victim, 5_000_000e6, address(vault));
        vm.prank(attacker);
        usdc.approve(address(router), type(uint256).max);
    }

    // -------------------------------------------------------------------------
    // Attack 1: ERC-4626 First-Depositor / Inflation + Donation Attack (Fresh Vault)
    // -------------------------------------------------------------------------
    function test_Attack_Vault_FirstDepositorInflationAndDonation() public {
        // Deploy a fresh Vault with 0 initial deposits
        vm.startPrank(owner);
        BrokexRegistry freshReg = new BrokexRegistry(address(usdc), owner, treasury, operator);
        BrokexVault freshVault = new BrokexVault(address(freshReg));
        vm.stopPrank();

        _fundAndApprove(attacker, 2_000_000e6, address(freshVault));
        _fundAndApprove(victim, 2_000_000e6, address(freshVault));

        // Attacker deposits 1 wei and donates 100,000 USDC directly to inflate share price
        vm.startPrank(attacker);
        uint256 attackerShares = freshVault.deposit(1, attacker);
        usdc.transfer(address(freshVault), 100_000e6);
        vm.stopPrank();

        // Victim deposits 10,000 USDC (much smaller than 100,000 USDC donation)
        vm.prank(victim);
        uint256 victimShares = freshVault.deposit(10_000e6, victim);

        // Victim MUST receive meaningful shares (decimalsOffset = 3 -> 1,000x virtual shares)
        assertGt(victimShares, 0, "VULN: Victim received 0 shares!");

        // Attacker redeems all shares; verify attacker CANNOT profit from victim's deposit
        vm.prank(attacker);
        uint256 attackerOut = freshVault.redeem(attackerShares, attacker, attacker);
        vm.prank(victim);
        uint256 victimOut = freshVault.redeem(victimShares, victim, victim);

        // With decimalsOffset = 3 (1,000 virtual shares), attacker loses ~50% of donation to 0x0 virtual shares
        assertLt(attackerOut, 60_000e6, "VULN: Attacker profited or broke even on inflation attack!");
        assertGt(victimOut, 9_900e6, "VULN: Victim lost excessive funds to inflation attack!");
    }

    // -------------------------------------------------------------------------
    // Attack 2: Hundred Finance / ERC-4626 Rounding Arbitrage Loop (Deposit/Mint/Withdraw/Redeem)
    // -------------------------------------------------------------------------
    function test_Attack_Vault_RoundingArbitrageLoop() public {
        uint256 startBal = usdc.balanceOf(attacker);

        vm.startPrank(attacker);
        for (uint256 i = 0; i < 100; ++i) {
            uint256 amt = 1 + (i * 7);
            uint256 sh = vault.deposit(amt, attacker);
            if (sh > 0) vault.redeem(sh, attacker, attacker);

            uint256 mintSh = 1 + (i * 13);
            vault.mint(mintSh, attacker);
            uint256 maxW = vault.maxWithdraw(attacker);
            if (maxW > 0) vault.withdraw(maxW, attacker, attacker);
        }
        vm.stopPrank();

        uint256 endBal = usdc.balanceOf(attacker);
        assertLe(endBal, startBal, "VULN: Attacker extracted free USDC via ERC-4626 rounding!");
    }

    // -------------------------------------------------------------------------
    // Attack 3: Atomic Flash-Loan-Style Deposit -> OpenLong -> CloseLong -> Redeem
    // -------------------------------------------------------------------------
    function test_Attack_Vault_AtomicFlashDepositTradeRedeem() public {
        AtomicFlashStyleAttacker bot = new AtomicFlashStyleAttacker(
            address(vault), address(router), address(longManager), address(shortManager), address(usdc)
        );
        usdc.mint(address(bot), 500_000e6);

        uint256 profit = bot.atomicDepositOpenCloseRedeem(address(nvda), 200_000e6, 50_000e6);
        assertEq(profit, 0, "VULN: Atomic flash-loan style cycle generated net profit!");
    }

    // -------------------------------------------------------------------------
    // Attack 4: FIFO Double-Withdraw / RequestRedeem + Instant Withdraw Bypass
    // -------------------------------------------------------------------------
    function test_Attack_Vault_FifoDoubleWithdrawAndInstantBypass() public {
        vm.startPrank(attacker);
        uint256 sh = vault.deposit(10_000e6, attacker);
        uint256 reqId = vault.requestRedeem(sh);

        // Attempt instant withdraw/redeem while FIFO queue is non-empty -> MUST revert
        vm.expectRevert(BrokexTypes.QueueNotEmpty.selector);
        vault.withdraw(1e6, attacker, attacker);

        vm.expectRevert(BrokexTypes.QueueNotEmpty.selector);
        vault.redeem(1, attacker, attacker);
        vm.stopPrank();

        // Process FIFO
        vault.processWithdrawals(10);

        // Attempt to process again or claimWithdrawal when direct transfer succeeded
        (uint256 count, uint256 paid) = vault.processWithdrawals(10);
        assertEq(count, 0);
        assertEq(paid, 0);
        (address rOwner, uint128 rRem,) = vault.withdrawalQueue(reqId);
        assertEq(rOwner, attacker);
        assertEq(rRem, 0);

        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.NothingToClaim.selector);
        vault.claimWithdrawal();
    }

    // -------------------------------------------------------------------------
    // Attack 5: FIFO Dust Griefing (MAX_FIFO_BATCH Bounded Clearing)
    // -------------------------------------------------------------------------
    function test_Attack_Vault_FifoDustGriefingBounded() public {
        vm.startPrank(attacker);
        vault.deposit(100e6, attacker);
        // Spam 60 dust requests of 1 share each (worth 0 USDC)
        for (uint256 i = 0; i < 60; ++i) {
            vault.requestRedeem(1);
        }
        vm.stopPrank();

        // Victim also queues a real withdrawal
        vm.startPrank(victim);
        uint256 vSh = vault.deposit(5_000e6, victim);
        vault.requestRedeem(vSh);
        vm.stopPrank();

        // Keeper clears in 2 bounded batches (50 + 11) -> victim gets paid cleanly, no permanent DoS
        (uint256 c1,) = vault.processWithdrawals(50);
        (uint256 c2, uint256 p2) = vault.processWithdrawals(50);
        assertEq(c1, 50);
        assertEq(c2, 11);
        assertGe(p2, 4_999e6);
        assertEq(vault.totalQueuedShares(), 0);
    }

    // -------------------------------------------------------------------------
    // Attack 6: Borrow / Backstop Into Reserved FIFO Liquidity Must Revert
    // -------------------------------------------------------------------------
    function test_Attack_Vault_BorrowCannotTouchFifoReserve() public {
        // LP1 queued all 100,000 USDC in FIFO
        uint256 lp1Sh = vault.balanceOf(lp1);
        vm.prank(lp1);
        vault.requestRedeem(lp1Sh);

        // Attacker tries to open a leveraged long borrowing from Vault -> MUST revert
        vm.prank(attacker);
        vm.expectRevert(BrokexTypes.InsufficientVaultLiquidity.selector);
        router.openLong(address(nvda), 10_000e6, 20_000, 1, _dl());
    }
}
