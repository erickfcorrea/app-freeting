/** Simulcast layer wanted for one remote camera/screen tile. */
export type Layer = "high" | "medium" | "low";

export type LayerInput = {
  isPinnedOrSpotlight: boolean;
  isFullscreen: boolean;
  visibleTiles: number;
  dataSaver: boolean;
  isScreen: boolean;
};

/**
 * Layer to request for one remote tile. `null` (off-page, unsubscribed) is
 * decided by the caller, which passes it straight to the transport's `setLayers`.
 */
export function pickLayer(t: LayerInput): Layer {
  if (t.isScreen) return "high";
  if (t.dataSaver) return "low";
  if (t.isPinnedOrSpotlight || t.isFullscreen) return "high";
  if (t.visibleTiles <= 4) return "medium";
  return "low";
}
