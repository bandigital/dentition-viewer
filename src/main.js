import './style.css';
import { TeethViewer } from './viewer/TeethViewer.js';
import { createPanel } from './ui/panel.js';

const viewer = new TeethViewer(document.getElementById('viewer'));
createPanel(document.getElementById('panel'), viewer);

// Handy for experimenting from the browser console, e.g. teethViewer.setMissing(36, true)
window.teethViewer = viewer;
