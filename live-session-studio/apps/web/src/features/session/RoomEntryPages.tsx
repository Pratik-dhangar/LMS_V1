import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Clipboard, PanelsTopLeft } from 'lucide-react';
import { Button } from '../../ui/primitives';
import { ThemeButton } from '../../ui/ThemeProvider';
import { useToast } from '../../ui/Toast';
import { LAST_LEFT_ROOM_KEY, createRoom, joinRoom, joinRoomByCode, loadRoomAuth, rejoinRoom, saveRoomAuth, type CreateRoomResponse } from './api';
import { sessionStrings as copy } from './sessionStrings';
import './roomEntry.css';

function RoomEntry({ children, joining = false }: { children: ReactNode; joining?: boolean }) {
  return (
    <div className="room-entry">
      <header className="room-entry-header">
        <a className="room-entry-brand" href="/"><PanelsTopLeft size={20} aria-hidden /> {copy.studio}</a>
        <nav className="room-entry-nav">
          <a href={joining ? '/' : '/join'}>{joining ? copy.create : copy.joinButton}</a>
          <ThemeButton />
        </nav>
      </header>
      <main className="room-entry-main">{children}</main>
    </div>
  );
}

function openRoom(roomId: string) {
  window.location.assign(`/session/${encodeURIComponent(roomId)}`);
}

export function CreateRoomPage() {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Pick<CreateRoomResponse, 'roomId' | 'learnerJoinCode'> | null>(null);
  const showToast = useToast();

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    try {
      const room = await createRoom();
      saveRoomAuth(room.roomId, { token: room.trainerToken, role: 'trainer' });
      setCreated({ roomId: room.roomId, learnerJoinCode: room.learnerJoinCode });
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.createError);
    } finally {
      setCreating(false);
    }
  };

  const joinLink = created && new URL(`/join?${new URLSearchParams({ roomId: created.roomId, code: created.learnerJoinCode })}`, window.location.origin).href;
  const copyLink = async () => {
    if (!joinLink) return;
    try {
      await navigator.clipboard.writeText(joinLink);
      showToast(copy.copied);
    } catch {
      showToast(copy.copyError, true);
    }
  };

  return (
    <RoomEntry>
      <section className="room-entry-card" aria-labelledby="create-title">
        <h1 id="create-title">{copy.create}</h1>
        <p>{copy.createDescription}</p>
        {error && <p role="alert" className="room-entry-error">{error}</p>}
        {created && joinLink ? (
          <div className="room-entry-actions" data-testid="room-created-card">
            <div className="room-entry-code">
              <span>{copy.joinCode}</span>
              <strong data-testid="created-join-code">{created.learnerJoinCode}</strong>
              <a data-testid="created-join-link" href={joinLink}>{joinLink}</a>
            </div>
            <Button onClick={() => void copyLink()}><Clipboard aria-hidden /> {copy.copyLink}</Button>
            <Button variant="primary" data-testid="enter-session-btn" onClick={() => openRoom(created.roomId)}>
              {copy.enter} <ArrowRight aria-hidden />
            </Button>
          </div>
        ) : (
          <Button variant="primary" data-testid="create-room-btn" disabled={creating} onClick={() => void handleCreate()}>
            {creating ? copy.creating : copy.createButton} <ArrowRight aria-hidden />
          </Button>
        )}
      </section>
    </RoomEntry>
  );
}

export function JoinRoomPage() {
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const [previousRoom] = useState(() => params.has('code') ? null : sessionStorage.getItem(LAST_LEFT_ROOM_KEY));
  const previousAuth = previousRoom ? loadRoomAuth(previousRoom) : null;
  const [joinCode, setJoinCode] = useState(params.get('code') ?? '');
  const [displayName, setDisplayName] = useState<string>(copy.learner);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const code = joinCode.trim().toUpperCase();
      const name = displayName.trim() || copy.learner;
      const linkedRoom = params.get('roomId');
      const joined = linkedRoom
        ? { ...await joinRoom(linkedRoom, code, name), roomId: linkedRoom }
        : await joinRoomByCode(code, name);
      enterAsLearner(joined.roomId, joined.learnerToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.joinError);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejoin = async () => {
    if (!previousRoom || previousAuth?.role !== 'learner') return;
    setSubmitting(true);
    setError(null);
    try {
      const { learnerToken } = await rejoinRoom(previousRoom, previousAuth.token);
      enterAsLearner(previousRoom, learnerToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.joinError);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <RoomEntry joining>
      <form className="room-entry-card" aria-labelledby="join-title" onSubmit={(event) => void handleSubmit(event)}>
        <h1 id="join-title">{copy.join}</h1>
        <p>{copy.joinDescription}</p>
        {error && <p role="alert" className="room-entry-error" data-testid="join-error">{error}</p>}
        <label htmlFor="join-code">{copy.joinCode}</label>
        <input id="join-code" data-testid="join-code-input" value={joinCode} required autoCapitalize="characters" spellCheck={false}
          onChange={(event) => setJoinCode(event.target.value)} placeholder={copy.codePlaceholder} />
        <label htmlFor="join-name">{copy.name}</label>
        <input id="join-name" data-testid="join-name-input" value={displayName} required autoComplete="given-name" maxLength={100}
          onChange={(event) => setDisplayName(event.target.value)} />
        <Button type="submit" variant="primary" data-testid="join-submit-btn" disabled={submitting}>
          {submitting ? copy.joining : copy.joinButton} <ArrowRight aria-hidden />
        </Button>
        {previousAuth?.role === 'learner' && (
          <Button type="button" disabled={submitting} onClick={() => void handleRejoin()}>{copy.rejoin}</Button>
        )}
      </form>
    </RoomEntry>
  );
}

function enterAsLearner(roomId: string, token: string) {
  saveRoomAuth(roomId, { token, role: 'learner' });
  sessionStorage.removeItem(LAST_LEFT_ROOM_KEY);
  openRoom(roomId);
}
