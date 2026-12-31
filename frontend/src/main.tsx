import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { Demo, Benchmarks } from './components/Proof';
const page = location.pathname.replace(/\/$/, '');
const Root = page === '/demo' ? Demo : page === '/benchmarks' ? Benchmarks : App;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
