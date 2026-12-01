// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAaveV4Hub, IAaveV4Spoke} from "../interfaces/IAaveV4.sol";
import {BrokexTypes} from "./BrokexTypes.sol";

/// @title AaveV4Helper
/// @notice Shared, balance-delta-verified Aave V4 USDC compartment operations for BrokexVault and ShortManager.
library AaveV4Helper {
    using SafeERC20 for IERC20;

    /// @notice Returns the real Aave V4 supplied USDC value (principal + accrued yield) from the Spoke.
    function suppliedAssets(address spoke, uint256 reserveId, address account) internal view returns (uint256) {
        if (spoke == address(0)) return 0;
        return IAaveV4Spoke(spoke).getUserSuppliedAssets(reserveId, account);
    }

    /// @notice Returns the Aave V4 Hub utilization in BPS and available Hub USDC liquidity.
    function hubStatus(address hub, uint256 assetId)
        internal
        view
        returns (uint256 utilBps, uint256 availableLiquidity)
    {
        if (hub == address(0)) return (0, 0);
        availableLiquidity = IAaveV4Hub(hub).getAssetLiquidity(assetId);
        uint256 totalOwed = IAaveV4Hub(hub).getAssetTotalOwed(assetId);
        uint256 totalSupplied = availableLiquidity + totalOwed;
        utilBps = totalSupplied == 0 ? 0 : Math.mulDiv(totalOwed, BrokexTypes.BPS, totalSupplied);
    }

    /// @notice Supplies USDC to Aave V4 Spoke and verifies exact USDC balance delta leaving `address(this)`.
    function supply(address usdc, address spoke, uint256 reserveId, uint256 amount)
        internal
        returns (uint256 actualSupplied)
    {
        if (spoke == address(0) || amount == 0) return 0;
        uint256 balBefore = IERC20(usdc).balanceOf(address(this));
        if (amount > balBefore) amount = balBefore;
        if (amount == 0) return 0;

        IERC20(usdc).forceApprove(spoke, amount);
        IAaveV4Spoke(spoke).supply(reserveId, amount, address(this));
        IERC20(usdc).forceApprove(spoke, 0);

        uint256 balAfter = IERC20(usdc).balanceOf(address(this));
        actualSupplied = balBefore > balAfter ? balBefore - balAfter : 0;
    }

    /// @notice Withdraws up to `requestedAmount` USDC from Aave V4 Spoke, clamped to user supply and Hub liquidity,
    ///         and verifies the actual USDC received via balance delta.
    function withdraw(
        address usdc,
        address spoke,
        address hub,
        uint256 reserveId,
        uint256 assetId,
        uint256 requestedAmount
    ) internal returns (uint256 actualWithdrawn) {
        if (spoke == address(0) || requestedAmount == 0) return 0;

        uint256 userSupplied = IAaveV4Spoke(spoke).getUserSuppliedAssets(reserveId, address(this));
        if (userSupplied == 0) return 0;

        uint256 hubLiq = hub == address(0) ? userSupplied : IAaveV4Hub(hub).getAssetLiquidity(assetId);
        uint256 toWithdraw = Math.min(requestedAmount, Math.min(userSupplied, hubLiq));
        if (toWithdraw == 0) return 0;

        uint256 balBefore = IERC20(usdc).balanceOf(address(this));
        IAaveV4Spoke(spoke).withdraw(reserveId, toWithdraw, address(this));
        uint256 balAfter = IERC20(usdc).balanceOf(address(this));
        actualWithdrawn = balAfter > balBefore ? balAfter - balBefore : 0;
    }
}
