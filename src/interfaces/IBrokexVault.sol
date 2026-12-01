// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IBrokexVault {
    function borrowForLong(uint256 amount) external;
    function repayFromLong(uint256 repaidUsdc, uint256 realizedBadDebtUsdc) external;
    function depositLpFee(uint256 amount) external;
    function coverShortDeficit(uint256 deficitUsdc) external returns (uint256 coveredUsdc);

    function vaultGrossAssetsWithoutLongDebt() external view returns (uint256);
    function availableLiquidityForNewLongs() external view returns (uint256);
    function availableLiquidityForBackstop() external view returns (uint256);
    function queuedWithdrawalAssets() external view returns (uint256);
    function aaveSuppliedAssets() external view returns (uint256);
    function aaveUtilizationBps() external view returns (uint256);
}
