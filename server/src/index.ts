import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from '../../shared/types/room.js';
import { config } from './config.js';
import { RoomStore } from './rooms/roomStore.js';
import { registerSocketHandlers } from './socket/handlers.js';

const app = express();
app.use(
  cors({
    origin: config.clientOrigins,
    methods: ['GET', 'POST'],
  }),
);
app.use(express.json());

const store = new RoomStore();

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'chill-server',
    activeRooms: store.getActiveRoomCount(),
    timestamp: Date.now(),
  });
});

app.get('/api/rooms/:roomId', (req, res) => {
  const summary = store.getRoomSummary(req.params.roomId);
  if (!summary) {
    res.status(404).json({
      ok: false,
      errorCode: 'ROOM_NOT_FOUND',
      error: 'This room does not exist or has already ended.',
    });
    return;
  }

  res.json({ ok: true, room: summary });
});

const httpServer = http.createServer(app);

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: config.clientOrigins,
    methods: ['GET', 'POST'],
  },
});

registerSocketHandlers(io, store);

httpServer.listen(config.port, () => {
  console.log(`Chill server listening on http://localhost:${config.port}`);
});
