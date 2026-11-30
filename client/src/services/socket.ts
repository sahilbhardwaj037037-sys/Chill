import { io, type Socket } from 'socket.io-client';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../../shared/types/room';

export type ChillSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socketInstance: ChillSocket | null = null;

export function getSocket(): ChillSocket {
  if (!socketInstance) {
    const url = import.meta.env.VITE_SERVER_URL || undefined;
    socketInstance = io(url, {
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      transports: ['websocket', 'polling'],
    });
  }
  return socketInstance;
}
