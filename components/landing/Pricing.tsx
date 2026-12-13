import React from 'react';
import { ArrowRight } from 'lucide-react';

interface PricingProps {
  onSignup: () => void;
}

const Pricing: React.FC<PricingProps> = ({ onSignup }) => (
  <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-16 bg-[#EDF6F9] px-4 py-16 sm:px-6 sm:py-20 md:py-24">
    <div className="mx-auto flex max-w-5xl flex-col overflow-hidden rounded-[1.5rem] bg-[#006D77] text-white shadow-xl shadow-[#006D77]/10 sm:rounded-[2rem] md:flex-row">
      <div className="flex-1 p-7 sm:p-10 lg:p-14">
        <h2 id="pricing-title" className="shane-serif text-3xl font-black leading-tight sm:text-4xl lg:text-5xl">
          The whole app is free.
        </h2>
        <p className="mt-4 max-w-xl text-base leading-relaxed sm:text-lg">
          Run as many pools as you like. Invite everyone in your group and track every ticket. All features are free for captains and members alike.
        </p>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#EDF6F9] sm:text-base">
          Your group buys its own tickets and handles contributions outside the app. We never take a cut of your winnings.
        </p>
      </div>
      <div className="relative flex flex-col items-center justify-center gap-5 border-t-2 border-dashed border-[#83C5BE] px-6 py-8 md:w-72 md:border-l-2 md:border-t-0 lg:w-80">
        <span aria-hidden="true" className="absolute -left-4 -top-4 h-8 w-8 rounded-full bg-[#EDF6F9]" />
        <span aria-hidden="true" className="absolute -right-4 -top-4 h-8 w-8 rounded-full bg-[#EDF6F9] md:-bottom-4 md:-left-4 md:top-auto" />
        <p className="flex flex-col items-center gap-2">
          <span className="text-xs font-black uppercase tracking-[0.2em] text-[#FFDDD2]">App cost</span>
          <span className="shane-serif text-6xl font-black sm:text-7xl">$0</span>
        </p>
        <button
          type="button"
          onClick={onSignup}
          className="inline-flex items-center gap-2 rounded-2xl bg-[#FFDDD2] px-6 py-3.5 font-black text-[#004B53] transition-colors hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          Get started free <ArrowRight aria-hidden="true" size={18} />
        </button>
      </div>
    </div>
  </section>
);

export default Pricing;
