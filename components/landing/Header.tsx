import React, { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import ShaneMascot from '../ShaneMascot';
import LoginModal from '../LoginModal';

const links = [
  { label: 'How it works', href: '/#how-it-works' },
  { label: 'What’s free', href: '/#pricing' },
  { label: 'FAQ', href: '/#faq' },
  { label: 'Terms', href: '/terms' },
];

const Header: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'signup' | null>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const showAuth = (next: 'login' | 'signup') => {
    setOpen(false);
    setMode(next);
  };

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50 border-b border-[#006D77]/10 bg-white/95 text-[#00545C] backdrop-blur-lg">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:h-20 sm:px-8">
          <a href="/" className="flex items-center gap-3" aria-label="Shane's Retirement Fund home">
            <ShaneMascot size="sm" decorative />
            <span className="shane-serif text-lg font-black leading-tight">
              Shane's<span className="hidden sm:inline"> Retirement</span> Fund
            </span>
          </a>
          <button type="button" className="rounded-xl p-2 lg:hidden" onClick={() => setOpen(!open)}
            aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} aria-controls="site-navigation">
            {open ? <X /> : <Menu />}
          </button>
          <nav id="site-navigation" aria-label="Main"
            className={`${open ? 'flex' : 'hidden'} absolute inset-x-0 top-full flex-col gap-2 bg-white p-5 text-sm font-bold shadow-md lg:static lg:flex lg:flex-row lg:items-center lg:gap-7 lg:bg-transparent lg:p-0 lg:shadow-none`}>
            {links.map(({ label, href }) => (
              <a key={href} href={href} onClick={() => setOpen(false)} className="py-3 hover:underline">{label}</a>
            ))}
            <button type="button" onClick={() => showAuth('login')} className="py-3 lg:ml-5 hover:underline">Log in</button>
            <button type="button" onClick={() => showAuth('signup')}
              className="rounded-full bg-[#006D77] px-5 py-3 text-white hover:bg-[#004B53]">
              Get started free
            </button>
          </nav>
        </div>
      </header>
      <LoginModal isOpen={mode !== null} onClose={() => setMode(null)} initialMode={mode ?? 'login'} />
    </>
  );
};

export default Header;
