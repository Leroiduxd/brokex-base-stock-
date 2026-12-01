// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BrokexTypes} from "../libraries/BrokexTypes.sol";

interface IBrokexRegistry {
    function owner() external view returns (address);
    function operator() external view returns (address);
    function treasury() external view returns (address);
    function usdc() external view returns (address);
    function router() external view returns (address);
    function vault() external view returns (address);
    function longManager() external view returns (address);
    function shortManager() external view returns (address);
    function aaveSpoke() external view returns (address);
    function aaveHub() external view returns (address);
    function aaveUsdcReserveId() external view returns (uint256);
    function aaveUsdcAssetId() external view returns (uint256);
    function globalAaveEnabled() external view returns (bool);
    function opensPaused() external view returns (bool);

    function isOwnerOrOperator(address account) external view returns (bool);
    function isAssetRegistered(address asset) external view returns (bool);
    function getAssetConfig(address asset) external view returns (BrokexTypes.AssetConfig memory);
    function getActiveAssets() external view returns (address[] memory);
    function getFeeConfig() external view returns (BrokexTypes.FeeConfig memory);
    function getLongRateConfig() external view returns (BrokexTypes.LongRateConfig memory);
    function getVaultAaveConfig() external view returns (BrokexTypes.AaveCompartmentConfig memory);
    function getShortAaveConfig() external view returns (BrokexTypes.AaveCompartmentConfig memory);

    // Centralized Oracle Views (single bytecode copy, 4 independent CL/TWAP modes per asset)
    function getRiskPrice18(address asset) external view returns (uint256);
    function tryGetRiskPrice18(address asset) external view returns (bool ok, uint256 price18);
    function verifySwapExecution(address asset, uint256 execPrice18) external view;
}
