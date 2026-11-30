import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import App from './App';

describe('Live Session Studio Web App Placeholder', () => {
  it('renders the header title and role status', () => {
    render(<App />);
    expect(screen.getByText('Live Session Studio')).toBeInTheDocument();
    expect(screen.getByText('Protocol v1')).toBeInTheDocument();
  });

  it('renders 1-to-1 video tiles and infinite canvas', () => {
    render(<App />);
    expect(screen.getByText('Trainer Camera')).toBeInTheDocument();
    expect(screen.getByText('Learner Camera')).toBeInTheDocument();
    expect(screen.getByText('Infinite Synced Canvas')).toBeInTheDocument();
  });
});
