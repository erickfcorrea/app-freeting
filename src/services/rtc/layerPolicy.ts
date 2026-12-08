export type Rid = "f" | "h" | "q";

export type LayerInput = {
  isPinnedOrSpotlight: boolean;
  isFullscreen: boolean;
  visibleTiles: number;
  dataSaver: boolean;
  isScreen: boolean;
};

/**
 * Simulcast layer to request for one remote tile. `null` (off-page) is decided
 * by the caller, which passes it straight to `SfuTransport.setLayers`.
 */
export function pickRid(t: LayerInput): Rid | null {
  if (t.isScreen) return "f";
  if (t.dataSaver) return "q";
  if (t.isPinnedOrSpotlight || t.isFullscreen) return "f";
  if (t.visibleTiles <= 4) return "h";
  return "q";
}
