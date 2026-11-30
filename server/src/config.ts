const defaultOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173'];

const extraOrigins = (process.env.CLIENT_ORIGIN ?? '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

export const config = {
  port: Number(process.env.PORT) || 3001,
  clientOrigins: Array.from(new Set([...defaultOrigins, ...extraOrigins])),
  maxParticipantsPerRoom: 12,
  maxChatHistory: 100,
  maxMessageLength: 500,
  maxNameLength: 32,
};
