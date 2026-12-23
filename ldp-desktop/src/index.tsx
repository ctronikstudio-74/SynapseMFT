import React from 'react';
import { createRoot } from 'react-dom/client';
import './LDPDesktop.css';
import LDPDesktop from './LDPDesktop';

const root = createRoot(document.getElementById('root')!);
root.render(<LDPDesktop />);
