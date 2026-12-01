// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAerodromeCLPool} from "../interfaces/IAerodromeCLPool.sol";
import {BrokexTypes} from "./BrokexTypes.sol";

/// @title AerodromeLib
/// @notice Exact TickMath, sqrtPriceX96 <-> USD (1e18) price conversions, and TWAP observe helper
///         for Aerodrome Slipstream Concentrated Liquidity pools.
library AerodromeLib {
    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;
    int24 internal constant MIN_TICK = -887272;
    int24 internal constant MAX_TICK = 887272;

    /// @notice Returns the price scaling factor 10^(18 + assetDecimals - 6) (or divided if assetDecimals < 6).
    function priceScaleFactor(uint8 assetDecimals) internal pure returns (uint256) {
        if (assetDecimals >= BrokexTypes.USDC_DECIMALS) {
            return 10 ** (18 + uint256(assetDecimals) - BrokexTypes.USDC_DECIMALS);
        }
        return 10 ** (18 - (BrokexTypes.USDC_DECIMALS - uint256(assetDecimals)));
    }

    /// @notice Converts a Uniswap V3 / Aerodrome CL sqrtPriceX96 to a 1e18 USD price per 1.0 full stock token.
    function sqrtPriceX96ToPrice18(uint160 sqrtPriceX96, bool usdcIsToken0, uint8 assetDecimals)
        internal
        pure
        returns (uint256 price18)
    {
        if (sqrtPriceX96 == 0) return 0;
        uint256 scale = priceScaleFactor(assetDecimals);

        if (sqrtPriceX96 <= type(uint128).max) {
            uint256 ratioX192 = uint256(sqrtPriceX96) * uint256(sqrtPriceX96);
            if (usdcIsToken0) {
                // price1_per_0 = ratioX192 / 2^192 = stock_raw / usdc_raw
                // usdc_raw / stock_raw = 2^192 / ratioX192
                price18 = Math.mulDiv(uint256(1) << 192, scale, ratioX192);
            } else {
                // price1_per_0 = usdc_raw / stock_raw = ratioX192 / 2^192
                price18 = Math.mulDiv(ratioX192, scale, uint256(1) << 192);
            }
        } else {
            uint256 ratioX128 = Math.mulDiv(sqrtPriceX96, sqrtPriceX96, uint256(1) << 64);
            if (usdcIsToken0) {
                price18 = Math.mulDiv(uint256(1) << 128, scale, ratioX128);
            } else {
                price18 = Math.mulDiv(ratioX128, scale, uint256(1) << 128);
            }
        }
    }

    /// @notice Reads current spot price (1e18 USD per 1.0 stock) from pool.slot0().
    function getSpotPrice18(address pool, bool usdcIsToken0, uint8 assetDecimals) internal view returns (uint256) {
        (uint160 sqrtPriceX96,,,,,) = IAerodromeCLPool(pool).slot0();
        return sqrtPriceX96ToPrice18(sqrtPriceX96, usdcIsToken0, assetDecimals);
    }

    /// @notice Computes the arithmetic-mean TWAP price (1e18 USD per 1.0 stock) directly from pool.observe().
    /// @return ok True if the pool returned a valid observation for twapWindowSeconds.
    /// @return price18 TWAP price in 1e18 USD per 1.0 stock.
    function tryGetTwapPrice18(address pool, uint32 twapWindowSeconds, bool usdcIsToken0, uint8 assetDecimals)
        internal
        view
        returns (bool ok, uint256 price18)
    {
        if (twapWindowSeconds == 0) return (false, 0);
        uint32[] memory secondsAgos = new uint32[](2);
        secondsAgos[0] = twapWindowSeconds;
        secondsAgos[1] = 0;

        try IAerodromeCLPool(pool).observe(secondsAgos) returns (
            int56[] memory tickCumulatives, uint160[] memory
        ) {
            if (tickCumulatives.length < 2) return (false, 0);
            int56 tickCumulativesDelta = tickCumulatives[1] - tickCumulatives[0];
            int56 window = int56(uint56(twapWindowSeconds));
            int24 meanTick = int24(tickCumulativesDelta / window);
            // Always round toward negative infinity (Uniswap V3 OracleLibrary standard)
            if (tickCumulativesDelta < 0 && (tickCumulativesDelta % window != 0)) {
                meanTick--;
            }
            if (meanTick < MIN_TICK || meanTick > MAX_TICK) return (false, 0);
            uint160 sqrtPriceX96 = getSqrtRatioAtTick(meanTick);
            price18 = sqrtPriceX96ToPrice18(sqrtPriceX96, usdcIsToken0, assetDecimals);
            ok = price18 > 0;
        } catch {
            return (false, 0);
        }
    }

    /// @notice Converts raw stock shares to USDC (6 decimals) at price18 (round down).
    function sharesToUsdc(uint256 shares, uint256 price18, uint8 assetDecimals) internal pure returns (uint256) {
        if (shares == 0 || price18 == 0) return 0;
        return Math.mulDiv(shares, price18, priceScaleFactor(assetDecimals));
    }

    /// @notice Converts raw stock shares to USDC (6 decimals) at price18 (round up).
    function sharesToUsdcCeil(uint256 shares, uint256 price18, uint8 assetDecimals) internal pure returns (uint256) {
        if (shares == 0 || price18 == 0) return 0;
        return Math.mulDiv(shares, price18, priceScaleFactor(assetDecimals), Math.Rounding.Ceil);
    }

    /// @notice Computes execution price (1e18 USD per 1.0 stock) from actual swap deltas.
    function calcExecPrice18(uint256 usdcAmount, uint256 stockAmount, uint8 assetDecimals)
        internal
        pure
        returns (uint256)
    {
        if (stockAmount == 0) return 0;
        return Math.mulDiv(usdcAmount, priceScaleFactor(assetDecimals), stockAmount);
    }

    /// @notice Standard Uniswap V3 TickMath.getSqrtRatioAtTick (exact Q64.96).
    function getSqrtRatioAtTick(int24 tick) internal pure returns (uint160 sqrtPriceX96) {
        unchecked {
            uint256 absTick = tick < 0 ? uint256(-int256(tick)) : uint256(int256(tick));
            if (absTick > uint256(int256(MAX_TICK))) revert BrokexTypes.TwapUnavailable();

            uint256 ratio =
                absTick & 0x1 != 0 ? 0xfffcb933bd6fad37aa2d162d1a594001 : 0x100000000000000000000000000000000;
            if (absTick & 0x2 != 0) ratio = (ratio * 0xfff97272373d413259a46990580e213a) >> 128;
            if (absTick & 0x4 != 0) ratio = (ratio * 0xfff2e50f5f656932ef12357cf3c7fdcc) >> 128;
            if (absTick & 0x8 != 0) ratio = (ratio * 0xffe5caca7e10e4e61c3624eaa0941cd0) >> 128;
            if (absTick & 0x10 != 0) ratio = (ratio * 0xffcb9843d60f6159c9db58835c926644) >> 128;
            if (absTick & 0x20 != 0) ratio = (ratio * 0xff973b41fa98c081472e6896dfb254c0) >> 128;
            if (absTick & 0x40 != 0) ratio = (ratio * 0xff2ea16466c96a3843ec78b326b52861) >> 128;
            if (absTick & 0x80 != 0) ratio = (ratio * 0xfe5dee046a99a2a811c461f1969c3053) >> 128;
            if (absTick & 0x100 != 0) ratio = (ratio * 0xfcbe86c7900a88aedcffc83b479aa3a4) >> 128;
            if (absTick & 0x200 != 0) ratio = (ratio * 0xf987a7253ac413176f2b074cf7815e54) >> 128;
            if (absTick & 0x400 != 0) ratio = (ratio * 0xf3392b0822b70005940c7a398e4b70f3) >> 128;
            if (absTick & 0x800 != 0) ratio = (ratio * 0xe7159475a2c29b7443b29c7fa6e889d9) >> 128;
            if (absTick & 0x1000 != 0) ratio = (ratio * 0xd097f3bdfd2022b8845ad8f792aa5825) >> 128;
            if (absTick & 0x2000 != 0) ratio = (ratio * 0xa9f746462d870fdf8a65dc1f90e061e5) >> 128;
            if (absTick & 0x4000 != 0) ratio = (ratio * 0x70d869a156d2a1b890bb3df62baf32f7) >> 128;
            if (absTick & 0x8000 != 0) ratio = (ratio * 0x31be135f97d08fd981231505542fcfa6) >> 128;
            if (absTick & 0x10000 != 0) ratio = (ratio * 0x9aa508b5b7a84e1c677de54f3e99bc9) >> 128;
            if (absTick & 0x20000 != 0) ratio = (ratio * 0x5d6af8dedb81196699c329225ee604) >> 128;
            if (absTick & 0x40000 != 0) ratio = (ratio * 0x2216e584f5fa1ea926041bedfe98) >> 128;
            if (absTick & 0x80000 != 0) ratio = (ratio * 0x48a170391f7dc42444e8fa2) >> 128;

            if (tick > 0) ratio = type(uint256).max / ratio;

            sqrtPriceX96 = uint160((ratio >> 32) + (ratio % (1 << 32) == 0 ? 0 : 1));
        }
    }
}
