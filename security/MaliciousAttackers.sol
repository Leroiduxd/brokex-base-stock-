// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BrokexVault} from "../src/BrokexVault.sol";
import {BrokexRouter} from "../src/BrokexRouter.sol";
import {LongManager} from "../src/LongManager.sol";
import {ShortManager} from "../src/ShortManager.sol";
import {BrokexRegistry} from "../src/BrokexRegistry.sol";
import {BrokexTypes} from "../src/libraries/BrokexTypes.sol";

/// @notice Attempts callback spoofing and cross-contract reentrancy against LongManager and ShortManager.
contract CallbackSpooferAttacker {
    LongManager public lm;
    ShortManager public sm;
    BrokexVault public vault;
    BrokexRouter public router;
    IERC20 public usdc;

    constructor(address lm_, address sm_, address vault_, address router_, address usdc_) {
        lm = LongManager(lm_);
        sm = ShortManager(sm_);
        vault = BrokexVault(vault_);
        router = BrokexRouter(router_);
        usdc = IERC20(usdc_);
    }

    function spoofLongCallback() external {
        lm.uniswapV3SwapCallback(1000e6, 0, abi.encode(address(usdc)));
    }

    function spoofShortCallback() external {
        sm.uniswapV3SwapCallback(1000e6, 0, "");
    }

    function tryDirectBorrowFromVault(uint256 amt) external {
        vault.borrowForLong(amt);
    }

    function tryDirectShortBackstop(address asset, uint128 shares, uint256 deficit) external {
        lm.requestShortBackstop(asset, address(this), shares, deficit);
    }

    function tryDirectCoverShortDeficit(uint256 deficit) external {
        vault.coverShortDeficit(deficit);
    }

    function tryDirectLongOpen(address asset, uint128 margin) external {
        usdc.transferFrom(msg.sender, address(lm), margin);
        lm.openLong(address(this), asset, margin, 20_000, 1, uint48(block.timestamp + 1 hours));
    }

    function tryDirectShortOpen(address asset, uint128 margin) external {
        usdc.transferFrom(msg.sender, address(sm), margin);
        sm.openShort(address(this), asset, margin, 20_000, type(uint128).max, uint48(block.timestamp + 1 hours));
    }
}

/// @notice Executes atomic single-transaction flash-loan-style sequences across all 5 contracts.
contract AtomicFlashStyleAttacker {
    BrokexVault public vault;
    BrokexRouter public router;
    LongManager public lm;
    ShortManager public sm;
    IERC20 public usdc;

    constructor(address vault_, address router_, address lm_, address sm_, address usdc_) {
        vault = BrokexVault(vault_);
        router = BrokexRouter(router_);
        lm = LongManager(lm_);
        sm = ShortManager(sm_);
        usdc = IERC20(usdc_);
        usdc.approve(address(vault), type(uint256).max);
        usdc.approve(address(router), type(uint256).max);
    }

    /// @notice Atomic sequence: deposit -> openLong -> accrue -> closeLong -> instant redeem
    function atomicDepositOpenCloseRedeem(address asset, uint256 lpAmt, uint128 tradeMargin)
        external
        returns (uint256 profitOrLoss)
    {
        uint256 startBal = usdc.balanceOf(address(this));

        uint256 shares = vault.deposit(lpAmt, address(this));
        uint128 posShares = router.openLong(asset, tradeMargin, 20_000, 1, uint48(block.timestamp + 1 hours));
        lm.accrueLongInterest();
        router.closeLong(asset, posShares, 1, uint48(block.timestamp + 1 hours));
        vault.redeem(shares, address(this), address(this));

        uint256 endBal = usdc.balanceOf(address(this));
        return endBal > startBal ? endBal - startBal : 0;
    }

    /// @notice Atomic sequence: openLong -> openShort -> closeLong -> closeShort in same block
    function atomicLongShortRoundTrip(address asset, uint128 longMargin, uint128 shortMargin)
        external
        returns (uint256 netGain)
    {
        uint256 startBal = usdc.balanceOf(address(this));
        uint128 lShares = router.openLong(asset, longMargin, 20_000, 1, uint48(block.timestamp + 1 hours));
        uint128 sShares =
            router.openShort(asset, shortMargin, 20_000, type(uint128).max, uint48(block.timestamp + 1 hours));
        router.closeShort(asset, sShares, type(uint128).max, uint48(block.timestamp + 1 hours));
        router.closeLong(asset, lShares, 1, uint48(block.timestamp + 1 hours));

        uint256 endBal = usdc.balanceOf(address(this));
        return endBal > startBal ? endBal - startBal : 0;
    }
}
