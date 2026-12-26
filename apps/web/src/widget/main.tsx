import { createRoot } from 'react-dom/client';
import { Widget } from './Widget';
import './widget.css';

const widgetKey = /^\/widget\/(web_[a-f0-9]{32})\/?$/.exec(window.location.pathname)?.[1];
if (widgetKey) createRoot(document.getElementById('root')!).render(<Widget widgetKey={widgetKey} />);
