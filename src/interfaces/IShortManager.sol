// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BrokexTypes} from "../libraries/BrokexTypes.sol";

interface IShortManager {
    function openShort(
        address trader,
        address asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 maxSharesIn,
        uint48 deadline
    ) external returns (uint128 sharesBorrowed, uint256 execPrice18);

    function closeShort(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 maxUsdcIn,
        uint48 deadline,
        bool fromReservation,
        uint64 expectedEpoch
    ) external returns (uint256 usdcCost, uint256 execPrice18);

    function addMargin(address trader, address asset, uint128 amountUsdc) external;

    function reserveShares(address trader, address asset, uint128 shares) external returns (uint64 positionEpoch);
    function releaseShares(address trader, address asset, uint128 shares, uint64 expectedEpoch) external;

    // LongManager-only recall execution
    function executeRecall(address trader, address asset, uint128 sharesToRecall, uint128 maxUsdcIn, uint48 deadline)
        external
        returns (uint128 actualSharesReturned);

    // Views
    function getPosition(address trader, address asset) external view returns (BrokexTypes.ShortPosition memory);
    function getShortHealth(address trader, address asset) external view returns (BrokexTypes.ShortHealth memory);
    function totalShortProvisionUsdc() external view returns (uint256);
    function claimableBrokexRevenue() external view returns (uint256);
    function aaveSuppliedAssets() external view returns (uint256);
}
