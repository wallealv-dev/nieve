import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Analytics } from '@vercel/analytics/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './index.css';
import { registerServiceWorker } from './pwa/register.js';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <Analytics />
    </QueryClientProvider>
  </StrictMode>,
);

if (typeof window !== 'undefined') {
  // The worker showed saved data because the signal was slow, and the current answer has just arrived.
  window.addEventListener('snow-monitor:data-updated', () => void queryClient.invalidateQueries());
  window.addEventListener('load', () => {
    void registerServiceWorker();
  });
}
