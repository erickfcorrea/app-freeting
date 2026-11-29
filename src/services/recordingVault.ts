import {
  UnlimitedRecordingSession,
  createRecordingSession,
  appendRecordingChunk,
  pauseRecordingSession,
  resumeRecordingSession,
  finalizeRecordingSession,
  getEffectiveRecordingDurationMs,
} from "@/domain/unlimitedRecorder";
import { sanitizeDownloadFilename } from "@/domain/securityGuard";

export interface StoredRecordingMeta {
  sessionId: string;
  roomCode: string;
  title: string;
  startedAtIso: string;
  durationSeconds: number;
  totalBytes: number;
  chunkCount: number;
  mimeType: string;
  transcriptSummary?: string;
  inProgress?: boolean;
}

export interface LiveMosaicTileSource {
  id: string;
  name: string;
  stream: MediaStream | null;
  isMuted?: boolean;
  isSpeaking?: boolean;
  avatarColor?: string;
}

export interface LiveMosaicFrameSnapshot {
  screenStream?: MediaStream | null;
  screenSharerName?: string;
  tiles: LiveMosaicTileSource[];
}

const DB_NAME = "freeting_unlimited_recordings_db";
const DB_VERSION = 1;
const META_STORE = "recordings_meta";
const CHUNKS_STORE = "recordings_chunks";

function openRecordingsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB not available in current environment"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "sessionId" });
      }
      if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
        const chunkStore = db.createObjectStore(CHUNKS_STORE, {
          keyPath: ["sessionId", "chunkIndex"],
        });
        chunkStore.createIndex("by_session", "sessionId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRecordingChunkToVault(
  sessionId: string,
  chunkIndex: number,
  blob: Blob
): Promise<boolean> {
  try {
    const db = await openRecordingsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CHUNKS_STORE, "readwrite");
      tx.objectStore(CHUNKS_STORE).put({
        sessionId,
        chunkIndex,
        blob,
        savedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function saveRecordingMetaToVault(
  meta: StoredRecordingMeta
): Promise<void> {
  try {
    const db = await openRecordingsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(META_STORE, "readwrite");
      tx.objectStore(META_STORE).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore in SSR or restricted mode
  }
}

export async function listRecordingsFromVault(): Promise<StoredRecordingMeta[]> {
  try {
    const db = await openRecordingsDb();
    const items = await new Promise<StoredRecordingMeta[]>((resolve, reject) => {
      const tx = db.transaction(META_STORE, "readonly");
      const req = tx.objectStore(META_STORE).getAll();
      req.onsuccess = () =>
        resolve((req.result as StoredRecordingMeta[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items
      .filter((item) => item.chunkCount > 0 || item.totalBytes > 0)
      .sort((a, b) => b.startedAtIso.localeCompare(a.startedAtIso));
  } catch {
    return [];
  }
}

export async function assembleRecordingBlobFromVault(
  sessionId: string,
  mimeType = "video/webm"
): Promise<Blob | null> {
  try {
    const db = await openRecordingsDb();
    const rows = await new Promise<
      Array<{ sessionId: string; chunkIndex: number; blob: Blob }>
    >((resolve, reject) => {
      const tx = db.transaction(CHUNKS_STORE, "readonly");
      const index = tx.objectStore(CHUNKS_STORE).index("by_session");
      const req = index.getAll(IDBKeyRange.only(sessionId));
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!rows.length) return null;
    rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
    return new Blob(
      rows.map((r) => r.blob),
      { type: mimeType }
    );
  } catch {
    return null;
  }
}

export async function deleteRecordingFromVault(
  sessionId: string
): Promise<void> {
  try {
    const db = await openRecordingsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([META_STORE, CHUNKS_STORE], "readwrite");
      tx.objectStore(META_STORE).delete(sessionId);
      const index = tx.objectStore(CHUNKS_STORE).index("by_session");
      const req = index.openCursor(IDBKeyRange.only(sessionId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export function getRecordingFileExtension(mimeType?: string): "mp4" | "webm" {
  return mimeType && mimeType.toLowerCase().includes("mp4") ? "mp4" : "webm";
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === "undefined") return;
  const safeFilename = sanitizeDownloadFilename(filename);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeFilename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/**
 * Cria um relógio de 30fps em Web Worker para que a gravação nunca congele
 * quando o usuário alterna de aba ou apresenta outra janela.
 */
function createBackgroundSafe30FpsTicker(onTick: () => void): () => void {
  if (typeof window !== "undefined" && typeof Worker !== "undefined") {
    try {
      const workerBlob = new Blob(
        [
          `const id = setInterval(() => postMessage(1), 33);
           onmessage = (e) => { if (e.data === "stop") { clearInterval(id); close(); } };`,
        ],
        { type: "application/javascript" }
      );
      const workerUrl = URL.createObjectURL(workerBlob);
      const worker = new Worker(workerUrl);
      worker.onmessage = () => onTick();
      return () => {
        try {
          worker.postMessage("stop");
          worker.terminate();
        } catch {
          // ignore
        }
        URL.revokeObjectURL(workerUrl);
      };
    } catch {
      // Fallback para setInterval na main thread se CSP/Worker falhar
    }
  }
  const timer = setInterval(onTick, 33);
  return () => clearInterval(timer);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawVideoElementFitted(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  x: number,
  y: number,
  w: number,
  h: number,
  mode: "cover" | "contain"
): boolean {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return false;

  if (mode === "contain") {
    const scale = Math.min(w / vw, h / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.drawImage(video, dx, dy, dw, dh);
    return true;
  }

  // cover
  const scale = Math.max(w / vw, h / vh);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(video, sx, sy, sw, sh, x, y, w, h);
  return true;
}

/**
 * Cria uma câmera virtual 720p a 30fps para dispositivos sem webcam física.
 */
export function createVirtualCameraStream(
  participantName: string,
  roomCode: string
): {
  stream: MediaStream;
  stopVirtualCamera: () => void;
} {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  let frame = 0;

  const draw = () => {
    if (!ctx) return;
    frame++;
    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, "#0D1016");
    grad.addColorStop(0.5, "#132A2E");
    grad.addColorStop(1, "#0D1016");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const pulse = Math.sin(frame * 0.06) * 14;
    ctx.beginPath();
    ctx.arc(
      canvas.width / 2,
      canvas.height / 2 - 20,
      108 + pulse,
      0,
      Math.PI * 2
    );
    ctx.strokeStyle = "rgba(13, 148, 136, 0.35)";
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2 - 20, 84, 0, Math.PI * 2);
    ctx.fillStyle = "#0D9488";
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 64px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      (participantName || "P").charAt(0).toUpperCase(),
      canvas.width / 2,
      canvas.height / 2 + 2
    );

    ctx.font = "bold 26px sans-serif";
    ctx.fillText(participantName, canvas.width / 2, canvas.height / 2 + 125);

    ctx.font = "18px sans-serif";
    ctx.fillStyle = "#5eead4";
    ctx.fillText(
      `Câmera Virtual HD • Sala ${roomCode} • ${new Date().toLocaleTimeString(
        "pt-BR"
      )}`,
      canvas.width / 2,
      canvas.height / 2 + 162
    );
    ctx.textAlign = "left";
  };
  draw();
  const stopTicker = createBackgroundSafe30FpsTicker(draw);

  const stream = canvas.captureStream(30);
  const stopVirtualCamera = () => {
    stopTicker();
    stream.getTracks().forEach((t) => t.stop());
  };

  return { stream, stopVirtualCamera };
}

/**
 * LiveUnlimitedMediaRecorder (Zero-RAM + Auto-Recovery + Mosaico Real 720p):
 * 1. Despeja cada bloco de 1 segundo direto no `IndexedDB` sem acumular `Blob[]` na RAM.
 * 2. Atualiza metadados de recuperação a cada 5s para não perder reuniões em quedas de energia.
 * 3. Compõe em tempo real múltiplas câmeras + compartilhamento de tela + legendas a 30fps via Web Worker.
 */
export class LiveUnlimitedMediaRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private session: UnlimitedRecordingSession;
  private fallbackMemoryChunks: Blob[] = []; // Só usado se o navegador bloquear IndexedDB
  private activeVaultWrites = new Set<Promise<unknown>>();
  private stopWorkerTicker: (() => void) | null = null;
  private videoElementPool = new Map<
    string,
    { streamId: string; video: HTMLVideoElement }
  >();
  private audioCtx: AudioContext | null = null;
  private audioDest: MediaStreamAudioDestinationNode | null = null;
  private attachedStreamIds = new Set<string>();
  private compositeStream: MediaStream | null = null;
  private onUpdate: (session: UnlimitedRecordingSession) => void;

  constructor(
    roomCode: string,
    onUpdate: (session: UnlimitedRecordingSession) => void
  ) {
    this.session = createRecordingSession(roomCode);
    this.onUpdate = onUpdate;
  }

  public getSession(): UnlimitedRecordingSession {
    return this.session;
  }

  public attachAudioStream(stream: MediaStream | null | undefined): void {
    if (!stream || !this.audioCtx || !this.audioDest) return;
    if (this.attachedStreamIds.has(stream.id)) return;
    if (!stream.getAudioTracks().some((t) => t.readyState === "live")) return;
    try {
      const source = this.audioCtx.createMediaStreamSource(stream);
      source.connect(this.audioDest);
      this.attachedStreamIds.add(stream.id);
    } catch {
      // ignore duplicate or ended stream
    }
  }

  private getOrBindHiddenVideo(
    poolKey: string,
    stream: MediaStream | null | undefined
  ): HTMLVideoElement | null {
    if (typeof document === "undefined" || !stream) return null;
    const liveTrack = stream
      .getVideoTracks()
      .find((t) => t.readyState === "live" && t.enabled);
    if (!liveTrack) return null;

    const existing = this.videoElementPool.get(poolKey);
    if (existing && existing.streamId === stream.id) {
      if (existing.video.paused) {
        existing.video.play().catch(() => {});
      }
      return existing.video;
    }

    if (existing) {
      existing.video.srcObject = null;
    }

    const vid = document.createElement("video");
    vid.muted = true;
    vid.playsInline = true;
    vid.autoplay = true;
    vid.srcObject = stream;
    vid.play().catch(() => {});
    this.videoElementPool.set(poolKey, { streamId: stream.id, video: vid });
    return vid;
  }

  private cleanupVideoElementPool(): void {
    for (const entry of this.videoElementPool.values()) {
      try {
        entry.video.pause();
        entry.video.srcObject = null;
      } catch {
        // ignore
      }
    }
    this.videoElementPool.clear();
  }

  public async start(options: {
    primaryVideoStream?: MediaStream | null;
    audioStreams?: Array<MediaStream | null | undefined>;
    roomCode: string;
    participantNames: string[];
    getActiveCaption?: () => string;
    getLiveMosaicSources?: () => LiveMosaicFrameSnapshot;
  }): Promise<UnlimitedRecordingSession> {
    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4;codecs=avc1,mp4a.40.2",
      "video/mp4",
    ];
    const selectedMime =
      mimeCandidates.find(
        (m) =>
          typeof MediaRecorder !== "undefined" &&
          typeof MediaRecorder.isTypeSupported === "function" &&
          MediaRecorder.isTypeSupported(m)
      ) || "";

    this.session = createRecordingSession(
      options.roomCode,
      Date.now(),
      selectedMime || "video/webm"
    );
    this.fallbackMemoryChunks = [];
    this.activeVaultWrites.clear();
    this.cleanupVideoElementPool();

    const combinedTracks: MediaStreamTrack[] = [];

    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext("2d");

      const drawParticipantTile = (
        tile: LiveMosaicTileSource,
        x: number,
        y: number,
        w: number,
        h: number,
        idx: number
      ) => {
        if (!ctx) return;
        ctx.save();
        drawRoundedRectPath(ctx, x, y, w, h, 16);
        ctx.fillStyle = "#161B24";
        ctx.fill();
        ctx.clip();

        const vid = this.getOrBindHiddenVideo(`tile_${tile.id}`, tile.stream);
        const drewVideo = vid
          ? drawVideoElementFitted(ctx, vid, x, y, w, h, "cover")
          : false;

        if (!drewVideo) {
          const cx = x + w / 2;
          const cy = y + h / 2 - 8;
          const avatarRadius = Math.max(24, Math.min(54, Math.min(w, h) * 0.2));
          ctx.beginPath();
          ctx.arc(cx, cy, avatarRadius, 0, Math.PI * 2);
          ctx.fillStyle =
            tile.avatarColor || (idx % 2 === 0 ? "#0D9488" : "#0369A1");
          ctx.fill();

          ctx.fillStyle = "#ffffff";
          ctx.font = `bold ${Math.round(avatarRadius * 0.85)}px sans-serif`;
          ctx.textAlign = "center";
          ctx.fillText(
            (tile.name || "P").charAt(0).toUpperCase(),
            cx,
            cy + avatarRadius * 0.3
          );
          ctx.textAlign = "left";
        }

        // Pill inferior com nome do participante
        const label = (tile.name || "Participante").slice(0, 28);
        ctx.font = "600 14px sans-serif";
        const textWidth = ctx.measureText(label).width;
        const pillW = Math.min(w - 20, textWidth + 24);
        ctx.fillStyle = "rgba(13, 16, 22, 0.78)";
        drawRoundedRectPath(ctx, x + 10, y + h - 36, pillW, 26, 8);
        ctx.fill();
        ctx.fillStyle = "#F8FAFC";
        ctx.fillText(label, x + 22, y + h - 18);
        ctx.restore();

        // Borda de voz ativa
        drawRoundedRectPath(ctx, x, y, w, h, 16);
        ctx.strokeStyle = tile.isSpeaking
          ? "#14B8A6"
          : "rgba(255, 255, 255, 0.09)";
        ctx.lineWidth = tile.isSpeaking ? 3 : 1;
        ctx.stroke();
      };

      const renderFrame = () => {
        if (!ctx) return;
        ctx.fillStyle = "#0D1016";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Cabeçalho discreto da gravação
        ctx.fillStyle = "rgba(21, 26, 35, 0.92)";
        ctx.fillRect(0, 0, canvas.width, 48);
        ctx.fillStyle = "#E2E8F0";
        ctx.font = "bold 16px sans-serif";
        ctx.fillText(`FREETING • Sala ${options.roomCode}`, 20, 30);

        const elapsedSec = Math.floor(
          getEffectiveRecordingDurationMs(this.session) / 1000
        );
        const hh = String(Math.floor(elapsedSec / 3600)).padStart(2, "0");
        const mm = String(Math.floor((elapsedSec % 3600) / 60)).padStart(
          2,
          "0"
        );
        const ss = String(elapsedSec % 60).padStart(2, "0");
        ctx.fillStyle = "#FB7185";
        ctx.font = "bold 15px monospace";
        ctx.fillText(`● REC ${hh}:${mm}:${ss}`, canvas.width - 165, 30);

        const snapshot: LiveMosaicFrameSnapshot = options.getLiveMosaicSources
          ? options.getLiveMosaicSources()
          : {
              tiles: (options.participantNames.length
                ? options.participantNames
                : ["Organizador"]
              ).map((name, index) => ({
                id: `p_${index}`,
                name,
                stream: index === 0 ? options.primaryVideoStream || null : null,
              })),
            };

        const stageTop = 60;
        const stageHeight = 644;
        const screenVid = this.getOrBindHiddenVideo(
          "screen_primary",
          snapshot.screenStream
        );
        const hasLiveScreen = Boolean(
          screenVid &&
            snapshot.screenStream
              ?.getVideoTracks()
              .some((t) => t.readyState === "live")
        );

        if (hasLiveScreen && screenVid) {
          // Layout Apresentação: Tela nítida à esquerda (76%) + Coluna de participantes à direita (24%)
          const screenX = 16;
          const screenW = 952;
          ctx.save();
          drawRoundedRectPath(ctx, screenX, stageTop, screenW, stageHeight, 16);
          ctx.fillStyle = "#05070A";
          ctx.fill();
          ctx.clip();
          drawVideoElementFitted(
            ctx,
            screenVid,
            screenX,
            stageTop,
            screenW,
            stageHeight,
            "contain"
          );
          ctx.restore();

          const sideTiles = snapshot.tiles.slice(0, 4);
          const sideX = 984;
          const sideW = 280;
          const gap = 10;
          const tileH =
            sideTiles.length > 0
              ? (stageHeight - gap * (sideTiles.length - 1)) / sideTiles.length
              : stageHeight;

          sideTiles.forEach((tile, idx) => {
            drawParticipantTile(
              tile,
              sideX,
              stageTop + idx * (tileH + gap),
              sideW,
              tileH,
              idx
            );
          });
        } else {
          // Layout Mosaico Automático de todos os participantes
          const tiles =
            snapshot.tiles.length > 0
              ? snapshot.tiles.slice(0, 9)
              : [
                  {
                    id: "fallback",
                    name: "Participante",
                    stream: options.primaryVideoStream || null,
                  },
                ];
          const count = tiles.length;
          const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
          const rows = Math.ceil(count / cols);
          const gap = 12;
          const padX = 16;
          const availW = canvas.width - padX * 2;
          const tileW = (availW - gap * (cols - 1)) / cols;
          const tileH = (stageHeight - gap * (rows - 1)) / rows;

          tiles.forEach((tile, idx) => {
            const r = Math.floor(idx / cols);
            const c = idx % cols;
            const itemsInRow =
              r === rows - 1 ? count - r * cols : cols;
            const rowWidth = itemsInRow * tileW + (itemsInRow - 1) * gap;
            const rowStartX = padX + (availW - rowWidth) / 2;
            const tx = rowStartX + c * (tileW + gap);
            const ty = stageTop + r * (tileH + gap);
            drawParticipantTile(tile, tx, ty, tileW, tileH, idx);
          });
        }

        // Barra de legenda ao vivo sobreposta caso ativa
        const caption = options.getActiveCaption?.();
        if (caption) {
          ctx.fillStyle = "rgba(8, 10, 15, 0.84)";
          drawRoundedRectPath(
            ctx,
            140,
            canvas.height - 68,
            canvas.width - 280,
            48,
            12
          );
          ctx.fill();
          ctx.fillStyle = "#F8FAFC";
          ctx.font = "500 18px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(caption.slice(0, 96), canvas.width / 2, canvas.height - 38);
          ctx.textAlign = "left";
        }
      };

      renderFrame();
      this.stopWorkerTicker = createBackgroundSafe30FpsTicker(renderFrame);

      const canvasStream = canvas.captureStream(30);
      canvasStream.getVideoTracks().forEach((t) => combinedTracks.push(t));
    } else {
      const realVideoTrack = options.primaryVideoStream
        ?.getVideoTracks()
        .find((t) => t.readyState === "live");
      if (realVideoTrack) combinedTracks.push(realVideoTrack);
    }

    if (typeof window !== "undefined") {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          if (audioCtx.state === "suspended") {
            await audioCtx.resume().catch(() => {});
          }
          this.audioCtx = audioCtx;
          const dest = audioCtx.createMediaStreamDestination();
          this.audioDest = dest;
          this.attachedStreamIds.clear();

          // Oscilador silencioso mantém trilha de áudio contínua mesmo com todos mutados
          const osc = audioCtx.createOscillator();
          const silentGain = audioCtx.createGain();
          silentGain.gain.value = 0;
          osc.connect(silentGain);
          silentGain.connect(dest);
          osc.start();

          for (const stream of options.audioStreams || []) {
            this.attachAudioStream(stream);
          }

          dest.stream.getAudioTracks().forEach((t) => combinedTracks.push(t));
        }
      } catch {
        options.primaryVideoStream
          ?.getAudioTracks()
          .forEach((t) => combinedTracks.push(t));
      }
    }

    // Registra metadados iniciais imediatamente para Auto-Recovery em caso de queda
    const startedAtIso = new Date(this.session.startedAtMs).toISOString();
    await saveRecordingMetaToVault({
      sessionId: this.session.sessionId,
      roomCode: this.session.roomCode,
      title: `Reunião FREETING (${this.session.roomCode})`,
      startedAtIso,
      durationSeconds: 1,
      totalBytes: 0,
      chunkCount: 0,
      mimeType: this.session.mimeType || "video/webm",
      inProgress: true,
    });

    this.compositeStream = new MediaStream(combinedTracks);
    const recorder = selectedMime
      ? new MediaRecorder(this.compositeStream, { mimeType: selectedMime })
      : new MediaRecorder(this.compositeStream);
    this.mediaRecorder = recorder;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        const nextChunkIndex = this.session.chunkCount;
        this.session = appendRecordingChunk(this.session, event.data.size);
        this.onUpdate({ ...this.session });

        const chunkBlob = event.data;
        const writeTask = saveRecordingChunkToVault(
          this.session.sessionId,
          nextChunkIndex,
          chunkBlob
        ).then((savedToDisk) => {
          if (!savedToDisk) {
            // Somente retém em RAM se o navegador bloquear IndexedDB (ex: modo anônimo estrito)
            this.fallbackMemoryChunks.push(chunkBlob);
          }
          // Auto-Recovery Checkpoint a cada 5 segundos
          if (this.session.chunkCount % 5 === 0) {
            const elapsedSec = Math.max(
              1,
              Math.round(getEffectiveRecordingDurationMs(this.session) / 1000)
            );
            return saveRecordingMetaToVault({
              sessionId: this.session.sessionId,
              roomCode: this.session.roomCode,
              title: `Reunião FREETING (${this.session.roomCode})`,
              startedAtIso,
              durationSeconds: elapsedSec,
              totalBytes: this.session.totalBytes,
              chunkCount: this.session.chunkCount,
              mimeType: this.session.mimeType || "video/webm",
              inProgress: true,
            });
          }
        });

        this.activeVaultWrites.add(writeTask);
        writeTask.finally(() => {
          this.activeVaultWrites.delete(writeTask);
        });
      }
    };

    recorder.start(1000);
    this.onUpdate({ ...this.session });
    return this.session;
  }

  public pause(): UnlimitedRecordingSession {
    if (this.mediaRecorder && this.mediaRecorder.state === "recording") {
      this.mediaRecorder.pause();
    }
    this.session = pauseRecordingSession(this.session);
    this.onUpdate({ ...this.session });
    return this.session;
  }

  public resume(): UnlimitedRecordingSession {
    if (this.mediaRecorder && this.mediaRecorder.state === "paused") {
      this.mediaRecorder.resume();
    }
    this.session = resumeRecordingSession(this.session);
    this.onUpdate({ ...this.session });
    return this.session;
  }

  public async stopAndSave(options: {
    title?: string;
    transcriptSummary?: string;
    autoDownload?: boolean;
  }): Promise<{ meta: StoredRecordingMeta; blob: Blob }> {
    if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
      await new Promise<void>((resolve) => {
        if (!this.mediaRecorder) {
          resolve();
          return;
        }
        this.mediaRecorder.onstop = () => resolve();
        try {
          if (this.mediaRecorder.state === "recording") {
            this.mediaRecorder.requestData();
          }
        } catch {
          // ignore
        }
        this.mediaRecorder.stop();
      });
    }

    if (this.stopWorkerTicker) {
      this.stopWorkerTicker();
      this.stopWorkerTicker = null;
    }
    this.cleanupVideoElementPool();

    if (this.audioCtx) {
      try {
        await this.audioCtx.close();
      } catch {
        // ignore
      }
      this.audioCtx = null;
      this.audioDest = null;
      this.attachedStreamIds.clear();
    }

    await Promise.allSettled(Array.from(this.activeVaultWrites));
    this.activeVaultWrites.clear();

    this.session = finalizeRecordingSession(this.session);
    this.onUpdate({ ...this.session });

    const mime = this.session.mimeType || "video/webm";
    const diskBlob = await assembleRecordingBlobFromVault(
      this.session.sessionId,
      mime
    );
    const blob =
      diskBlob ||
      new Blob(this.fallbackMemoryChunks, {
        type: mime,
      });
    this.fallbackMemoryChunks = [];

    const durationSeconds = Math.max(
      1,
      Math.round(this.session.accumulatedMs / 1000)
    );

    const meta: StoredRecordingMeta = {
      sessionId: this.session.sessionId,
      roomCode: this.session.roomCode,
      title: options.title || `Reunião FREETING (${this.session.roomCode})`,
      startedAtIso: new Date(this.session.startedAtMs).toISOString(),
      durationSeconds,
      totalBytes: blob.size || this.session.totalBytes,
      chunkCount: this.session.chunkCount,
      mimeType: mime,
      transcriptSummary: options.transcriptSummary,
      inProgress: false,
    };

    await saveRecordingMetaToVault(meta);

    if (options.autoDownload !== false && blob.size > 0) {
      const safeTime = new Date(this.session.startedAtMs)
        .toISOString()
        .slice(0, 19)
        .replace(/[:T]/g, "-");
      const ext = getRecordingFileExtension(this.session.mimeType);
      triggerBlobDownload(
        blob,
        `freeting-${this.session.roomCode}-${safeTime}-unlimited.${ext}`
      );
    }

    return { meta, blob };
  }
}
