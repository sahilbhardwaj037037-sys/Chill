/**
 * Stage 2 WebRTC Peer-to-Peer Architecture Contracts
 *
 * These interfaces define the future P2P DataChannel file transfer and
 * host-authoritative playback synchronization modules.
 *
 * Stage 1 does NOT implement P2P transfer or playback sync.
 */

export type PeerTransferStatus =
  | 'unavailable_stage1'
  | 'idle'
  | 'negotiating'
  | 'transferring'
  | 'paused'
  | 'completed'
  | 'error';

export interface MovieMetadata {
  fileName: string;
  fileSizeBytes: number;
  mimeType: 'video/mp4';
  durationSeconds?: number;
}

export interface TransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  status: PeerTransferStatus;
}

export interface PlaybackSyncState {
  isPlaying: boolean;
  currentTimeSeconds: number;
  updatedAt: number;
  authorityId: string;
}

export interface PeerTransportAdapter {
  readonly isAvailable: false;
  readonly stageNotice: string;
}

export const STAGE_1_PEER_NOTICE =
  'Peer-to-peer MP4 transfer and synchronized playback are scheduled for Stage 2. In Stage 1, you can preview a local MP4 file on your own device and chat in real time.';
