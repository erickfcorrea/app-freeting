/**
 * Qualidade de vídeo na malha P2P.
 *
 * Em P2P cada pessoa envia o próprio vídeo separadamente para cada uma das
 * outras, então a qualidade certa para cada conexão depende de como QUEM
 * RECEBE está exibindo quem envia. Cada participante calcula esse "nível de
 * exibição" para cada colega (localViewTiers) e avisa por DataChannel; quem
 * envia ajusta o codificador daquela conexão (videoBudget).
 */

export type ViewTier = "hidden" | "thumb" | "focus";

export const VIEW_TIERS: readonly ViewTier[] = ["hidden", "thumb", "focus"];

export function isViewTier(value: unknown): value is ViewTier {
  return typeof value === "string" && (VIEW_TIERS as readonly string[]).includes(value);
}

export interface LocalViewInput {
  /** Participantes remotos na sala (sem o próprio usuário). */
  remoteIds: readonly string[];
  /** Participantes na página atual da grade; null = todos visíveis. */
  visibleIds: ReadonlySet<string> | null;
  pinnedId: string | null;
  /** Quem está apresentando a tela (o tile dele é o destaque). */
  screenSharerId: string | null;
  /** Miniaturas ocultas durante uma apresentação. */
  thumbnailsHidden: boolean;
  dataSaver: boolean;
}

/** Como ESTE usuário está exibindo cada participante remoto. */
export function localViewTiers(input: LocalViewInput): Map<string, ViewTier> {
  const tiers = new Map<string, ViewTier>();
  const visibleRemotes = input.remoteIds.filter(
    (id) => !input.visibleIds || input.visibleIds.has(id)
  );
  for (const id of input.remoteIds) {
    let tier: ViewTier;
    // O destaque (apresentação ou fixado) não está na grade, mas está na tela.
    if (id === input.screenSharerId) {
      tier = "focus";
    } else if (id === input.pinnedId) {
      tier = input.dataSaver ? "thumb" : "focus";
    } else if (input.screenSharerId && input.thumbnailsHidden) {
      tier = "hidden";
    } else if (input.visibleIds && !input.visibleIds.has(id)) {
      tier = "hidden";
    } else if (input.dataSaver) {
      tier = "thumb";
    } else if (visibleRemotes.length <= 2) {
      tier = "focus";
    } else {
      tier = "thumb";
    }
    tiers.set(id, tier);
  }
  return tiers;
}

export interface VideoBudget {
  active: boolean;
  maxBitrate: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
}

/**
 * Limites do codificador de vídeo para UMA conexão P2P.
 * `tier` null = o outro lado não informou (versão antiga): regra só por tamanho de sala.
 */
export function videoBudget(opts: {
  totalPeers: number;
  tier: ViewTier | null;
  sharingScreen: boolean;
}): VideoBudget {
  const { totalPeers, tier, sharingScreen } = opts;
  const budget = (maxBitrate: number, maxFramerate: number, scale: number): VideoBudget => ({
    active: true,
    maxBitrate,
    maxFramerate,
    scaleResolutionDownBy: scale,
  });

  if (sharingScreen) {
    return budget(totalPeers >= 8 ? 1_200_000 : 2_000_000, 18, 1);
  }
  if (tier === "hidden") {
    // Ninguém está vendo: não envia vídeo nenhum por essa conexão.
    return { active: false, maxBitrate: 0, maxFramerate: 0, scaleResolutionDownBy: 1 };
  }
  if (tier === "focus") {
    if (totalPeers <= 5) return budget(1_500_000, 30, 1);
    if (totalPeers <= 8) return budget(900_000, 24, 1);
    return budget(600_000, 20, 1.5);
  }
  // Miniatura, ou sem informação do outro lado.
  if (totalPeers >= 10) return budget(190_000, 15, 2.5);
  if (totalPeers >= 6) return budget(340_000, 20, 2);
  if (totalPeers >= 3) return budget(720_000, 24, 1.25);
  return budget(1_500_000, 30, 1);
}
