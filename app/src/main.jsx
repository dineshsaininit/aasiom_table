import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@fontsource-variable/outfit';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import { AppProvider } from './lib/store.jsx';
import { CallProvider } from './lib/call.jsx';
import App from './App.jsx';

if (window.aasiomDesktop) document.documentElement.classList.add('is-desktop', `os-${window.aasiomDesktop.platform}`);

const accent = localStorage.getItem('aasiom.accent');
if (accent) document.documentElement.dataset.accent = accent;

createRoot(document.getElementById('root')).render(
  <HashRouter>
    <AppProvider>
      <CallProvider>
        <App />
      </CallProvider>
    </AppProvider>
  </HashRouter>
);
