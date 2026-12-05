import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { PublicPages, SiteFooter } from './pages/PublicPages';

const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
const publicPage = pathname === '/privacidade' || pathname === '/sobre';
if (publicPage) document.title = `${pathname === '/privacidade' ? 'Política de privacidade' : 'Sobre'} | Ludora`;
createRoot(document.getElementById('root')!).render(<>
  {publicPage ? <PublicPages privacy={pathname === '/privacidade'} /> : <App />}
  <SiteFooter />
</>);
