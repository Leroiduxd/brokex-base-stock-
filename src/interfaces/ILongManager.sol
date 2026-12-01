// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BrokexTypes} from "../libraries/BrokexTypes.sol";

interface ILongManager {
    function openLong(
        address trader,
        address asset,
        uint128 marginUsdc,
        uint16 leverageBps,
        uint128 minSharesOut,
        uint48 deadline
    ) external returns (uint128 sharesReceived, uint256 execPrice18);

    function closeLong(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 minUsdcOut,
        uint48 deadline,
        bool fromReservation,
        uint64 expectedEpoch
    ) external returns (uint256 usdcProceeds, uint256 execPrice18);

    function requestPendingClose(
        address trader,
        address asset,
        uint128 sharesToClose,
        uint128 minUsdcOut,
        uint48 deadline
    ) external;

    function addMargin(address trader, address asset, uint128 amountUsdc) external returns (uint256 debtRepaid);

    function reserveShares(address trader, address asset, uint128 shares) external returns (uint64 positionEpoch);
    function releaseShares(address trader, address asset, uint128 shares, uint64 expectedEpoch) external;

    // ShortManager-only interface
    function borrowSharesForShort(address asset, uint128 shares) external;
    function returnSharesFromShort(address asset, uint128 shares) external;
    function requestShortBackstop(address asset, address shortTrader, uint128 sharesClosed, uint256 deficitUsdc)
        external
        returns (uint256 coveredUsdc);

    // Views used by Vault & Router
    function accrueLongInterest() external returns (uint256 newIndex);
    function previewLongDebtIndex() external view returns (uint256);
    function totalLongDebtUsdc() external view returns (uint256);
    function totalCreditProvisionUsdc() external view returns (uint256);
    function getPosition(address trader, address asset) external view returns (BrokexTypes.LongPosition memory);
    function getLongHealth(address trader, address asset) external view returns (BrokexTypes.LongHealth memory);
    function availableSharesForShort(address asset) external view returns (uint256);
    function recallDeficit(address asset) external view returns (uint256);
}
