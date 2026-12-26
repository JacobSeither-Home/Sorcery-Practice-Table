import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { captureErrors } from './feedback/feedback';
import { startApp } from './app/pwa';
import '@fontsource/cinzel/latin-500.css';
import '@fontsource/cinzel/latin-700.css';
import './ui/styles.css';
import './ui/phone.css';

captureErrors();
startApp();
createRoot(document.getElementById('root')!).render(<App />);
