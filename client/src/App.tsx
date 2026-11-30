import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SocketProvider } from './context/SocketContext';
import { ThemeProvider } from './context/ThemeContext';
import { HomePage } from './pages/HomePage';

const CreateRoomPage = lazy(() =>
  import('./pages/CreateRoomPage').then((m) => ({ default: m.CreateRoomPage })),
);
const JoinRoomPage = lazy(() =>
  import('./pages/JoinRoomPage').then((m) => ({ default: m.JoinRoomPage })),
);
const WatchRoomPage = lazy(() =>
  import('./pages/WatchRoomPage').then((m) => ({ default: m.WatchRoomPage })),
);

function RouteFallback() {
  return (
    <div className="min-h-dvh flex items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
      Loading Chill…
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <SocketProvider>
        <BrowserRouter>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/create" element={<CreateRoomPage />} />
              <Route path="/join" element={<JoinRoomPage />} />
              <Route path="/join/:roomId" element={<JoinRoomPage />} />
              <Route path="/room/:roomId" element={<WatchRoomPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </SocketProvider>
    </ThemeProvider>
  );
}

export default App;
