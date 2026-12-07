import { ThemeButton } from '../ThemeProvider';
import { iconCatalog } from './index';

export function IconsPage() {
  return (
    <div style={{ minHeight: '100dvh', padding: '24px', background: 'var(--studio-bg)', color: 'var(--studio-ink)' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '20px', fontWeight: 700 }}>Icon System ({iconCatalog.length} icons)</h1>
          <p style={{ fontSize: '13px', color: 'var(--studio-muted)' }}>
            24x24 grid, 1.75 stroke, round caps &amp; joins. Toggle theme to review light and dark contrast.
          </p>
        </div>
        <ThemeButton />
      </header>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
          gap: '12px',
        }}
      >
        {iconCatalog.map(({ name, Component, custom }) => (
          <div
            key={name}
            data-testid={`icon-card-${name}`}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '8px',
              padding: '14px 10px',
              borderRadius: '12px',
              border: '1px solid var(--studio-line)',
              background: 'var(--studio-surface)',
            }}
          >
            <Component width={24} height={24} />
            <span style={{ fontSize: '12px', fontWeight: 600 }}>{name}</span>
            <span style={{ fontSize: '10px', color: 'var(--studio-muted)' }}>{custom ? 'custom' : 'lucide'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
