// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IAerodromeCLPool, IUniswapV3SwapCallback} from "../../src/interfaces/IAerodromeCLPool.sol";
import {AerodromeLib} from "../../src/libraries/AerodromeLib.sol";

/// @notice Faithful mock of an Aerodrome Slipstream CLPool supporting Exact Input, Exact Output,
///         slot0(), observe() TWAP, and configurable execution fee / slippage simulation.
contract MockAerodromeCLPool is IAerodromeCLPool {
    using SafeERC20 for IERC20;

    address public immutable override token0;
    address public immutable override token1;
    int24 public immutable override tickSpacing = 10;
    uint24 public override fee = 500; // 0.05% (500 / 1e6)
    uint128 public override liquidity = 1e18;

    address public immutable usdc;
    address public immutable stock;
    bool public immutable usdcIsToken0;
    uint8 public immutable stockDecimals;

    uint256 public spotPrice18;
    uint256 public twapPrice18;
    int24 public spotTick;
    int24 public twapTick;
    uint160 public currentSqrtPriceX96;
    bool public twapAvailable = true;
    uint16 public fillRatioBps = 10_000; // 10_000 = 100% full fill; < 10_000 simulates partial fill at sqrtPriceLimit

    constructor(address usdc_, address stock_, uint256 initialPrice18_) {
        usdc = usdc_;
        stock = stock_;
        stockDecimals = IERC20Metadata(stock_).decimals();
        if (usdc_ < stock_) {
            token0 = usdc_;
            token1 = stock_;
            usdcIsToken0 = true;
        } else {
            token0 = stock_;
            token1 = usdc_;
            usdcIsToken0 = false;
        }
        _setSpotAndTwap(initialPrice18_, initialPrice18_);
    }

    function setPrice18(uint256 newPrice18) external {
        _setSpotAndTwap(newPrice18, newPrice18);
    }

    function setSpotPrice18(uint256 newSpot18) external {
        spotPrice18 = newSpot18;
        spotTick = _findTickForPrice(newSpot18);
        currentSqrtPriceX96 = AerodromeLib.getSqrtRatioAtTick(spotTick);
    }

    function setTwapPrice18(uint256 newTwap18) external {
        twapPrice18 = newTwap18;
        twapTick = _findTickForPrice(newTwap18);
    }

    function setTwapAvailable(bool available) external {
        twapAvailable = available;
    }

    function setFee(uint24 newFee) external {
        fee = newFee;
    }

    function setFillRatioBps(uint16 ratioBps) external {
        fillRatioBps = ratioBps;
    }

    function _setSpotAndTwap(uint256 spot_, uint256 twap_) internal {
        spotPrice18 = spot_;
        twapPrice18 = twap_;
        spotTick = _findTickForPrice(spot_);
        twapTick = _findTickForPrice(twap_);
        currentSqrtPriceX96 = AerodromeLib.getSqrtRatioAtTick(spotTick);
    }

    /// @dev Binary searches exact int24 tick whose getSqrtRatioAtTick converts closest to targetPrice18.
    function _findTickForPrice(uint256 targetPrice18) internal view returns (int24) {
        int24 lo = -200_000;
        int24 hi = 200_000;
        for (uint256 i = 0; i < 24; ++i) {
            int24 mid = (lo + hi) / 2;
            uint160 s = AerodromeLib.getSqrtRatioAtTick(mid);
            uint256 p = AerodromeLib.sqrtPriceX96ToPrice18(s, usdcIsToken0, stockDecimals);
            if (usdcIsToken0) {
                // Higher tick => higher sqrtPrice => lower USD/stock price
                if (p > targetPrice18) lo = mid + 1;
                else hi = mid;
            } else {
                // Higher tick => higher sqrtPrice => higher USD/stock price
                if (p < targetPrice18) lo = mid + 1;
                else hi = mid;
            }
        }
        return lo;
    }

    function slot0() external view override returns (uint160, int24, uint16, uint16, uint16, bool) {
        return (currentSqrtPriceX96, spotTick, 10, 1000, 1000, true);
    }

    function observe(uint32[] calldata secondsAgos)
        external
        view
        override
        returns (int56[] memory tickCumulatives, uint160[] memory secondsPerLiquidityCumulativeX128s)
    {
        require(twapAvailable, "OLD");
        tickCumulatives = new int56[](secondsAgos.length);
        secondsPerLiquidityCumulativeX128s = new uint160[](secondsAgos.length);
        int56 base = int56(1_000_000_000);
        for (uint256 i = 0; i < secondsAgos.length; ++i) {
            tickCumulatives[i] = base - int56(int256(twapTick) * int256(uint256(secondsAgos[i])));
        }
    }

    function swap(
        address recipient,
        bool zeroForOne,
        int256 amountSpecified,
        uint160,
        bytes calldata data
    ) external override returns (int256 amount0, int256 amount1) {
        require(amountSpecified != 0, "AS");
        bool buyingStock = (zeroForOne == usdcIsToken0);
        uint256 usdcIn;
        uint256 usdcOut;
        uint256 stockIn;
        uint256 stockOut;

        {
            uint256 scale = AerodromeLib.priceScaleFactor(stockDecimals);
            if (amountSpecified > 0) {
                uint256 amtIn = Math.mulDiv(uint256(amountSpecified), fillRatioBps, 10_000);
                uint256 amtInAfterFee = Math.mulDiv(amtIn, 1_000_000 - fee, 1_000_000);
                if (buyingStock) {
                    usdcIn = amtIn;
                    stockOut = Math.mulDiv(amtInAfterFee, scale, spotPrice18);
                } else {
                    stockIn = amtIn;
                    usdcOut = Math.mulDiv(amtInAfterFee, spotPrice18, scale);
                }
            } else {
                uint256 amtOut = Math.mulDiv(uint256(-amountSpecified), fillRatioBps, 10_000);
                if (buyingStock) {
                    stockOut = amtOut;
                    uint256 rawUsdcIn = Math.mulDiv(amtOut, spotPrice18, scale, Math.Rounding.Ceil);
                    usdcIn = Math.mulDiv(rawUsdcIn, 1_000_000, 1_000_000 - fee, Math.Rounding.Ceil);
                } else {
                    usdcOut = amtOut;
                    uint256 rawStockIn = Math.mulDiv(amtOut, scale, spotPrice18, Math.Rounding.Ceil);
                    stockIn = Math.mulDiv(rawStockIn, 1_000_000, 1_000_000 - fee, Math.Rounding.Ceil);
                }
            }
        }

        if (stockOut > 0) IERC20(stock).safeTransfer(recipient, stockOut);
        if (usdcOut > 0) IERC20(usdc).safeTransfer(recipient, usdcOut);

        if (usdcIsToken0) {
            amount0 = usdcIn > 0 ? int256(usdcIn) : -int256(usdcOut);
            amount1 = stockIn > 0 ? int256(stockIn) : -int256(stockOut);
        } else {
            amount0 = stockIn > 0 ? int256(stockIn) : -int256(stockOut);
            amount1 = usdcIn > 0 ? int256(usdcIn) : -int256(usdcOut);
        }

        uint256 payTokenBalBefore = buyingStock ? IERC20(usdc).balanceOf(address(this)) : IERC20(stock).balanceOf(address(this));
        IUniswapV3SwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        uint256 payTokenBalAfter = buyingStock ? IERC20(usdc).balanceOf(address(this)) : IERC20(stock).balanceOf(address(this));

        uint256 expectedIn = buyingStock ? usdcIn : stockIn;
        require(payTokenBalAfter >= payTokenBalBefore + expectedIn, "IIA");
    }
}
