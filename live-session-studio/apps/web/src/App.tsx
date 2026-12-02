import React from 'react';
import { HarnessPage } from './features/board/HarnessPage';
import { CreateRoomPage, JoinRoomPage, SessionPage } from './features/session/RoomPages';

export const App: React.FC = () => {
  const path = typeof window !== 'undefined' ? window.location.pathname : '/';

  if (path === '/harness') {
    return <HarnessPage />;
  }
  if (path === '/join') {
    return <JoinRoomPage />;
  }
  if (path.startsWith('/session/')) {
    const roomId = decodeURIComponent(path.slice('/session/'.length).replace(/\/+$/, ''));
    if (roomId) {
      return <SessionPage roomId={roomId} />;
    }
  }

  return <CreateRoomPage />;
};

export default App;
