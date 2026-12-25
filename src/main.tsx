import './lib/polyfills';
import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {isWebOsRuntime} from './lib/storage';
import './index.css';

// Detect Flexbox `gap` support (landed in Chromium 84; LG webOS 5 / OLED55CX6LA uses Chromium 68)
function detectFlexGapSupport(): void {
  try {
    const flex = document.createElement('div');
    flex.style.display = 'flex';
    flex.style.flexDirection = 'column';
    flex.style.rowGap = '1px';
    flex.style.position = 'absolute';
    flex.style.visibility = 'hidden';
    flex.appendChild(document.createElement('div'));
    flex.appendChild(document.createElement('div'));
    document.documentElement.appendChild(flex);
    const supported = flex.scrollHeight === 1;
    flex.parentNode?.removeChild(flex);
    if (!supported) {
      document.documentElement.classList.add('no-flex-gap');
    }
  } catch {
    document.documentElement.classList.add('no-flex-gap');
  }
}

function syncTvRootScale(): void {
  try {
    const w = window.innerWidth || document.documentElement.clientWidth || 1920;
    const h = window.innerHeight || document.documentElement.clientHeight || 1080;
    // Android TV baseline virtual canvas is 960dp x 540dp (1 CSS rem = 16dp):
    // 1280x720 -> 21.33px | 1920x1080 -> 32px | 3840x2160 (LG OLED55CX6LA) -> 64px
    const scale = Math.min(w / 960, h / 540);
    const rootPx = Math.max(14, scale * 16);
    document.documentElement.style.fontSize = `${rootPx.toFixed(2)}px`;
  } catch {
    // Fall back to @media CSS scaling
  }
}

if (typeof document !== 'undefined') {
  detectFlexGapSupport();
  syncTvRootScale();
  if (isWebOsRuntime()) {
    document.documentElement.classList.add('zen-tv-scale');
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncTvRootScale);
    window.addEventListener('orientationchange', syncTvRootScale);
  }
}

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{children: React.ReactNode}, ErrorBoundaryState> {
  state: ErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {error};
  }

  componentDidCatch(error: Error): void {
    console.error('[ZenTV] Render failure:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: '48px',
            backgroundColor: '#121212',
            color: '#F4F1EA',
            fontFamily: 'sans-serif',
            height: '100%',
          }}
        >
          <h1 style={{color: '#D4AF37', fontSize: '24px', marginBottom: '12px'}}>
            ZenTV Startup Error
          </h1>
          <pre style={{whiteSpace: 'pre-wrap', fontSize: '15px', color: '#E05353'}}>
            {this.state.error.message || String(this.state.error)}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

function showFatalBootFallback(msg: string): void {
  const rootEl = document.getElementById('root');
  if (!rootEl || rootEl.childElementCount > 0) return;
  const box = document.createElement('div');
  box.setAttribute(
    'style',
    'padding:48px;background:#121212;color:#F4F1EA;font-family:sans-serif;height:100%;'
  );
  const title = document.createElement('h1');
  title.setAttribute('style', 'color:#D4AF37;font-size:24px;margin-bottom:12px;');
  title.textContent = 'ZenTV Boot Error';
  const pre = document.createElement('pre');
  pre.setAttribute('style', 'white-space:pre-wrap;font-size:15px;color:#E05353;');
  pre.textContent = msg;
  box.appendChild(title);
  box.appendChild(pre);
  rootEl.appendChild(box);
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (evt) => {
    showFatalBootFallback(evt.message || String(evt.error || 'Unknown script error'));
  });
  window.addEventListener('unhandledrejection', (evt) => {
    const reason = evt.reason;
    showFatalBootFallback(reason instanceof Error ? reason.message : String(reason || 'Unhandled rejection'));
  });
  document.addEventListener('webOSRelaunch', () => {
    try {
      const palm = (window as unknown as {PalmSystem?: {activate?: () => void}}).PalmSystem;
      if (palm && typeof palm.activate === 'function') {
        palm.activate();
      }
      window.focus();
    } catch {
      // Ignore on non-webOS runtimes
    }
  });
}

const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    createRoot(rootEl).render(
      <RootErrorBoundary>
        <App />
      </RootErrorBoundary>
    );
  } catch (err) {
    showFatalBootFallback(err instanceof Error ? err.message : String(err));
  }
}
