export const graphicsPresets = {
  low: { maxPixelRatio: 1.0, shadows: false, shadowMapSize: 1024 },
  medium: { maxPixelRatio: 1.5, shadows: true, shadowMapSize: 2048 },
  high: { maxPixelRatio: 2.0, shadows: true, shadowMapSize: 4096 },
} as const;
export type GraphicsQuality = keyof typeof graphicsPresets;
