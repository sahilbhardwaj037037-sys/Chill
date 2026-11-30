export const config = {
  port: Number(process.env.PORT) || 3001,
  clientOrigins: process.env.CLIENT_ORIGIN
    ? process.env.CLIENT_ORIGIN.split(',').map((o) => o.trim())
    : ['http://localhost:5173', 'http://127.0.0.1:5173'],
  maxParticipantsPerRoom: 12,
  maxChatHistory: 100,
  maxMessageLength: 500,
  maxNameLength: 32,
};
