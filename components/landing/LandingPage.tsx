import React, { Suspense, useState, useEffect } from 'react';
import { parseJoinCode } from '../../utils/joinInvite';
import LoginModal from '../LoginModal';
import { useLocation } from 'react-router-dom';
import Header from './Header';
import Hero from './Hero';
import HowItWorks from './HowItWorks';
import VideoSection from './VideoSection';
import Features from './Features';
import Pricing from './Pricing';
import FAQ from './FAQ';
import FinalCTA from './FinalCTA';
import Footer from './Footer';

const TermsOfService = React.lazy(() => import('./TermsOfService'));
const PrivacyPolicy = React.lazy(() => import('./PrivacyPolicy'));
const AboutUs = React.lazy(() => import('./AboutUs'));
const ContactPage = React.lazy(() => import('./ContactPage'));

type PageType = 'home' | 'terms' | 'privacy' | 'about' | 'contact';

const LandingPage: React.FC = () => {
  const [signupOpen, setSignupOpen] = useState(() => !!parseJoinCode(window.location.href));
  const { pathname } = useLocation();
  const currentPage: PageType = ({
    '/terms': 'terms',
    '/privacy': 'privacy',
    '/about': 'about',
    '/contact': 'contact',
  } as const)[pathname] ?? 'home';

  // Update document.title based on current page
  useEffect(() => {
    const titles: Record<PageType, string> = {
      home: "Shane's Retirement Fund — Pool Your Luck",
      terms: "Terms of Service — Shane's Retirement Fund",
      privacy: "Privacy Policy — Shane's Retirement Fund",
      about: "About Us — Shane's Retirement Fund",
      contact: "Contact — Shane's Retirement Fund",
    };
    document.title = titles[currentPage];
  }, [currentPage]);

  const openSignup = () => setSignupOpen(true);

  useEffect(() => {
    if (currentPage === 'home' && window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  }, [currentPage]);

  // Render sub-pages (lazy-loaded)
  if (currentPage !== 'home') {
    const SubPage = {
      terms: TermsOfService,
      privacy: PrivacyPolicy,
      about: AboutUs,
      contact: ContactPage,
    }[currentPage];

    return (
      <Suspense fallback={
        <div className="min-h-screen bg-[#EDF6F9] flex items-center justify-center">
          <div className="w-8 h-8 border-3 border-[#006D77] border-t-transparent rounded-full animate-spin" />
        </div>
      }>
        <SubPage onBack={() => window.location.assign('/')} />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#EDF6F9]">
      <Header />
      <main>
        <Hero onSignup={openSignup} />
        <VideoSection />
        <HowItWorks />
        <Features />
        <Pricing onSignup={openSignup} />
        <FAQ />
        <FinalCTA onSignup={openSignup} />
      </main>
      <Footer />
      <LoginModal isOpen={signupOpen} initialMode="signup" onClose={() => setSignupOpen(false)} />
    </div>
  );
};

export default LandingPage;
