import React from 'react';
import { HarnessPage } from './features/board/HarnessPage';
import { CreateRoomPage, JoinRoomPage } from './features/session/RoomEntryPages';
import { SessionPage } from './features/session/RoomPages';
import { SessionErrorBoundary } from './features/session/SessionErrorBoundary';
import { ThemeProvider } from './ui/ThemeProvider';
import { IconsPage } from './ui/icons/IconsPage';
import { ToastProvider } from './ui/Toast';

const Routes: React.FC = () => {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';

  if (path === '/harness') {
    return <HarnessPage />;
  }
  if (path === '/icons') {
    return <IconsPage />;
  }
  if (path === '/join') {
    return <JoinRoomPage />;
  }
  if (path.startsWith('/session/')) {
    const roomId = path.slice('/session/'.length).replace(/\/+$/, '');
    if (roomId) {
      return <SessionErrorBoundary key={roomId}><RoomRoute encodedId={roomId} /></SessionErrorBoundary>;
    }
  }

  return <CreateRoomPage />;
};

function RoomRoute({ encodedId }: { encodedId: string }) {
  return <SessionPage roomId={decodeURIComponent(encodedId)} />;
}

export const App: React.FC = () => <ThemeProvider><ToastProvider><Routes /></ToastProvider></ThemeProvider>;

export default App;
