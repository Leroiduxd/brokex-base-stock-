// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IAaveV4Hub, IAaveV4Spoke} from "../../src/interfaces/IAaveV4.sol";

/// @notice Faithful mock of Aave V4 Hub + Spoke with share-based yield accrual and simulated Hub utilization.
contract MockAaveV4Hub is IAaveV4Hub {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdc;
    uint256 public totalShares;
    uint256 public totalSuppliedAssets;
    uint256 public simulatedOwed; // simulates external borrows to control Hub utilization & liquidity

    constructor(address usdc_) {
        usdc = IERC20(usdc_);
    }

    function setSimulatedOwed(uint256 owed) external {
        simulatedOwed = owed;
    }

    /// @notice Simulates yield accrual by minting/donating USDC into the Hub without minting shares.
    function simulateYield(uint256 yieldUsdc) external {
        totalSuppliedAssets += yieldUsdc;
    }

    function add(uint256 amount) external returns (uint256 shares) {
        if (totalShares == 0 || totalSuppliedAssets == 0) {
            shares = amount;
        } else {
            shares = Math.mulDiv(amount, totalShares, totalSuppliedAssets, Math.Rounding.Floor);
        }
        totalShares += shares;
        totalSuppliedAssets += amount;
    }

    function remove(uint256 amount, address to) external returns (uint256 shares, uint256 actualOut) {
        uint256 liq = getAssetLiquidity(7);
        actualOut = Math.min(amount, liq);
        if (actualOut == 0 || totalSuppliedAssets == 0) return (0, 0);

        shares = Math.mulDiv(actualOut, totalShares, totalSuppliedAssets, Math.Rounding.Ceil);
        if (shares > totalShares) shares = totalShares;
        totalShares -= shares;
        totalSuppliedAssets -= actualOut;
        usdc.safeTransfer(to, actualOut);
    }

    function previewSharesToAssets(uint256 shares) public view returns (uint256) {
        if (totalShares == 0) return 0;
        return Math.mulDiv(shares, totalSuppliedAssets, totalShares, Math.Rounding.Floor);
    }

    function getAssetLiquidity(uint256) public view override returns (uint256) {
        uint256 bal = usdc.balanceOf(address(this));
        uint256 free = totalSuppliedAssets > simulatedOwed ? totalSuppliedAssets - simulatedOwed : 0;
        return Math.min(bal, free);
    }

    function getAssetTotalOwed(uint256) external view override returns (uint256) {
        return simulatedOwed;
    }

    function getAssetUnderlyingAndDecimals(uint256) external view override returns (address, uint8) {
        return (address(usdc), 6);
    }
}

contract MockAaveV4Spoke is IAaveV4Spoke {
    using SafeERC20 for IERC20;

    IERC20 public immutable usdc;
    MockAaveV4Hub public immutable hub;
    uint256 public constant USDC_RESERVE_ID = 7;

    mapping(address => uint256) public userShares;

    constructor(address usdc_, address hub_) {
        usdc = IERC20(usdc_);
        hub = MockAaveV4Hub(hub_);
    }

    function supply(uint256 reserveId, uint256 amount, address onBehalfOf)
        external
        override
        returns (uint256 shares, uint256 suppliedAmount)
    {
        require(reserveId == USDC_RESERVE_ID, "BAD_RES");
        usdc.safeTransferFrom(msg.sender, address(hub), amount);
        shares = hub.add(amount);
        userShares[onBehalfOf] += shares;
        return (shares, amount);
    }

    function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf)
        external
        override
        returns (uint256 shares, uint256 withdrawnAmount)
    {
        require(reserveId == USDC_RESERVE_ID, "BAD_RES");
        require(msg.sender == onBehalfOf, "ONLY_SELF");

        uint256 userAssets = getUserSuppliedAssets(reserveId, onBehalfOf);
        uint256 toWithdraw = Math.min(amount, userAssets);
        (shares, withdrawnAmount) = hub.remove(toWithdraw, msg.sender);
        if (shares > userShares[onBehalfOf]) shares = userShares[onBehalfOf];
        userShares[onBehalfOf] -= shares;
    }

    function getUserSuppliedAssets(uint256 reserveId, address user) public view override returns (uint256) {
        if (reserveId != USDC_RESERVE_ID) return 0;
        return hub.previewSharesToAssets(userShares[user]);
    }

    function getUserSuppliedShares(uint256 reserveId, address user) external view override returns (uint256) {
        if (reserveId != USDC_RESERVE_ID) return 0;
        return userShares[user];
    }

    function getReserve(uint256 reserveId) external view override returns (Reserve memory) {
        require(reserveId == USDC_RESERVE_ID, "BAD_RES");
        return Reserve({
            underlying: address(usdc),
            hub: address(hub),
            assetId: 7,
            decimals: 6,
            collateralRisk: 0,
            flags: 12,
            dynamicConfigKey: 0
        });
    }
}
