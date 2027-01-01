/// <reference types="vite/client" />
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import Landing from './landing/Landing';

const page = location.pathname.replace(/\/$/, '');
const legacy = ['#overview', '#bridge', '#terminal', '#lending', '#vault', '#telemetry'];
if ((!page && legacy.includes(location.hash)) || page === '/lending') {
  history.replaceState(
    null,
    '',
    '/app' + location.search + (page === '/lending' ? '#lending' : location.hash),
  );
}
const App = React.lazy(() => import('./components/Spend'));
const SmartAccount = React.lazy(() => import('./components/SmartAccount'));
const Demo = React.lazy(async () => ({ default: (await import('./components/Proof')).Demo }));
const Benchmarks = React.lazy(async () => ({
  default: (await import('./components/Proof')).Benchmarks,
}));
const Root =
  location.pathname === '/'
    ? Landing
    : import.meta.env.DEV && page === '/smart-account' && location.search === '?local'
      ? SmartAccount
      : page === '/demo' && new URLSearchParams(location.search).has('step')
        ? Demo
        : page === '/benchmarks'
          ? Benchmarks
          : App;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <React.Suspense
      fallback={
        <div role="status" className="p-6">
          Loading DenPay…
        </div>
      }
    >
      <Root />
    </React.Suspense>
  </React.StrictMode>,
);
