// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal Aave V4 Hub interface verified on Base Mainnet (0xa4d5947Eb727A052bae69C593FfC84247EC9864E)
interface IAaveV4Hub {
    function getAssetLiquidity(uint256 assetId) external view returns (uint256);
    function getAssetTotalOwed(uint256 assetId) external view returns (uint256);
    function getAssetUnderlyingAndDecimals(uint256 assetId) external view returns (address, uint8);
}

/// @notice Minimal Aave V4 Spoke interface verified on Base Mainnet (0x17905Db0e4A3514467539956c084180616AE7B8D)
interface IAaveV4Spoke {
    struct Reserve {
        address underlying;
        address hub;
        uint16 assetId;
        uint8 decimals;
        uint24 collateralRisk;
        uint8 flags;
        uint24 dynamicConfigKey;
    }

    function supply(uint256 reserveId, uint256 amount, address onBehalfOf)
        external
        returns (uint256 shares, uint256 suppliedAmount);

    function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf)
        external
        returns (uint256 shares, uint256 withdrawnAmount);

    function getUserSuppliedAssets(uint256 reserveId, address user) external view returns (uint256);
    function getUserSuppliedShares(uint256 reserveId, address user) external view returns (uint256);
    function getReserve(uint256 reserveId) external view returns (Reserve memory);
}
