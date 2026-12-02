import { Component, type ReactNode } from 'react';
import { Button } from '../../ui/primitives';
import { sessionStrings as copy } from './sessionStrings';

export class SessionErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="room-entry-main room-entry-recovery">
        <section className="room-entry-card" role="alert">
          <h1>{copy.recoveryTitle}</h1>
          <p>{copy.recoveryDescription}</p>
          <Button variant="primary" onClick={() => window.location.reload()}>{copy.reload}</Button>
          <a href="/">{copy.home}</a>
        </section>
      </main>
    );
  }
}
