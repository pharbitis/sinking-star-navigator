import './styles.css';
import { App } from './ui/App.ts';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');
new App(root);
