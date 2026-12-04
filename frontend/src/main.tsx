import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AuthGate } from './components/AuthGate';
import { UpdateGuard } from './services/appUpdate';

createRoot(document.getElementById('root')!).render(<>
  {/* Strażnik wersji POZA bramką logowania — także ekran logowania/oczekiwania musi się sam odświeżyć (Bartek 04.12) */}
  <UpdateGuard />
  <AuthGate><App /></AuthGate>
</>);
