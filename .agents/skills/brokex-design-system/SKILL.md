---
name: brokex-design-system
description: Design system for the BROKEX trading app (leveraged tokenized US stocks on Base). Use for ANY UI work - layout, components, typography, colors, charts, motion, theming, tables, forms.
---

# BROKEX design system

Direction: refined minimalism, Apple-like, dark-first. Calm, precise, premium.
Not neon, not cyberpunk, not "crypto". Distinction comes from restraint,
typography and spacing. This overrides any "bold/distinctive" guidance elsewhere.

## Tokens (CSS variables only, never hardcode colors)
- bg #000000 (page), #0B0B0D (canvas)
- surface-1 #111113 · surface-2 #1C1C1E · surface-3 #2C2C2E
- separator rgba(255,255,255,0.08), 1px hairlines, used sparingly
- text-primary #F5F5F7 · secondary #A1A1A6 · tertiary #8E8E93 (readable text, contrast >= 4.5:1) · disabled/placeholder #6E6E73
- accent #0A84FF (primary CTA, active tab, focus ring ONLY)
- positive #30D158 · negative #FF453A · warning #FF9F0A (values and PnL only)
- No gradients, glow, colored shadows. Blur only on sticky headers and modals.

## Typography
- Stack: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Inter", system-ui, sans-serif
- Self-host Inter as fallback. Never hotlink fonts.
- tabular-nums on EVERY number, price and table cell
- Weights 400/500/600 only
- Scale (px): 34 / 28 / 22 / 17 / 15 / 13 / 12 / 11
- Large metrics 28-34 semibold; body 13-15; captions 11-12 in secondary color
- Letter-spacing -0.02em at 22px+, -0.01em at 15-17px, 0 below
- Mono only for addresses and hashes
- Hierarchy through size, weight, color. Not through boxes.

## Shape and depth
- Radius: 12 panels, 10 inputs/buttons, 6 chips. Same everywhere.
- Depth by surface elevation (1 > 2 > 3), not shadows.
- No card inside card. Prefer open sections with whitespace and hairlines.
- Spacing scale 4/8/12/16/24/32/48.

## Layout
- Persistent left sidebar with icon AND text label. Active item: surface-2 + accent icon.
- Trade page: chart dominant, order panel right, tabbed table below.
- One primary action per view.

## Motion
- Easing cubic-bezier(0.32, 0.72, 0, 1), 200-300ms
- Number transitions on price/PnL, tab indicator slide, modal rise
- Respect prefers-reduced-motion. Nothing bounces or pulses except the DEMO dot.

## Charts
- Lightweight Charts: transparent bg, grid rgba(255,255,255,0.04), crosshair #6E6E73, candles use
  positive/negative tokens, volume at 25% opacity, axis labels 11px tertiary (#8E8E93).
- Recharts: single-hue lines, area fill 8% opacity, tooltip on surface-3.

## Every screen needs
Loading (skeleton), empty, error, and wrong-network states. Numbers always carry
a unit and consistent precision. Demo data is always labeled as simulated.

## Never
Pure white surfaces, rainbow gradients, emoji icons, more than one accent,
icon-only primary navigation, default shadcn look without token overrides,
decorative charts, marketing-style headlines inside the app.
