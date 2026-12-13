import React from 'react';
import { ArrowRight } from 'lucide-react';

const Hero: React.FC<{ onSignup: () => void }> = ({ onSignup }) => (
  <section className="relative overflow-hidden bg-gradient-to-b from-[#EDF6F9] to-[#FFF7E9] pt-24 sm:pt-32 lg:pt-40">
    <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 sm:px-8 md:grid-cols-[1.1fr_1fr] md:gap-3">
      <div className="text-center md:pb-16 md:text-left lg:pb-24">
        <p className="mb-4 text-xs font-extrabold uppercase tracking-[0.18em] text-[#006D77]">
          Free lottery pool manager
        </p>
        <h1 className="shane-serif text-[clamp(2.65rem,6.2vw,5rem)] font-black leading-[1.02] tracking-[-0.045em] text-[#004B53]">
          Pool together.<br />
          <span className="text-[#B54E2D]">Win together.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-md text-base font-medium leading-relaxed text-[#295D60] sm:text-lg md:mx-0">
          Invite your crew, scan tickets and check results in one place. Run as many pools as you like, with every feature free.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-4 md:justify-start">
          <button
            type="button"
            onClick={onSignup}
            className="inline-flex items-center gap-3 rounded-full bg-[#006D77] px-6 py-4 font-extrabold text-white shadow-lg shadow-[#006D77]/15 transition-colors hover:bg-[#004B53]"
          >
            Get started free <ArrowRight size={19} aria-hidden="true" />
          </button>
          <a href="#how-it-works" className="py-3 text-sm font-bold text-[#005A63] underline underline-offset-4">
            How it works
          </a>
        </div>
        <p className="mt-5 text-sm font-medium text-[#456567]">No credit card. No cut of your winnings.</p>
      </div>
      <div className="relative mx-auto w-[min(82%,22rem)] self-end md:w-full" aria-hidden="true">
        <div className="absolute inset-x-[3%] bottom-[-13%] aspect-square rounded-full bg-[#FFDBBD]" />
        <div className="absolute inset-x-[6%] bottom-[-10%] aspect-square rounded-full border-2 border-dashed border-white/80" />
        <img src="/shane-tickets.webp" alt="" fetchPriority="high" className="relative block aspect-square w-full object-contain object-bottom" />
      </div>
    </div>
  </section>
);

export default Hero;
