import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import App from './App';

describe('Live Session Studio Web App Routing', () => {
  it('renders the Create Room landing page at /', () => {
    window.history.pushState({}, '', '/');
    render(<App />);
    expect(screen.getByText('Live Session Studio')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Create a session' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join room' })).toHaveAttribute('href', '/join');
    expect(screen.getByTestId('create-room-btn')).toBeInTheDocument();
  });

  it('renders the Join Room page at /join', () => {
    window.history.pushState({}, '', '/join');
    render(<App />);
    expect(screen.getByText('Join Live Session')).toBeInTheDocument();
    expect(screen.getByLabelText('Join code')).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toBeInTheDocument();
    expect(screen.getByTestId('join-submit-btn')).toBeInTheDocument();
  });
});
