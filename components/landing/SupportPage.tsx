import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Heart } from 'lucide-react';
import { supportCheckoutUrl } from '../../lib/support';
import ShaneMascot from '../ShaneMascot';

const SupportPage: React.FC = () => {
  const [agreed, setAgreed] = useState(false);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Support the app — Shane's Retirement Fund";
    return () => { document.title = previousTitle; };
  }, []);

  return (
    <div className="min-h-screen bg-[#EDF6F9] px-4 text-[#004B53] sm:px-6">
      <header className="mx-auto flex max-w-3xl items-center justify-between gap-4 py-5 sm:py-8">
        <a href="/" className="shane-serif text-lg font-black leading-tight text-[#006D77] sm:text-xl">
          Shane’s Retirement Fund
        </a>
        <a href="/" className="inline-flex min-h-11 items-center gap-2 text-sm font-bold hover:underline">
          <ArrowLeft aria-hidden="true" size={16} /> Home
        </a>
      </header>

      <main className="mx-auto max-w-3xl overflow-hidden rounded-[1.5rem] bg-white shadow-xl shadow-[#006D77]/10 sm:rounded-[2rem]">
        <div className="flex flex-col items-center gap-5 bg-[#FFDDD2] px-6 py-8 text-center sm:flex-row-reverse sm:gap-9 sm:px-12 sm:py-10 sm:text-left">
          <div className="relative shrink-0">
            <ShaneMascot size="md" expression="happy" decorative className="sm:h-32 sm:w-32" />
            <span aria-hidden="true" className="absolute -bottom-1 -right-1 rounded-full bg-[#006D77] p-2 text-white ring-4 ring-[#FFDDD2]">
              <Heart size={18} fill="currentColor" />
            </span>
          </div>
          <div>
            <h1 className="shane-serif text-3xl font-black tracking-tight sm:text-4xl">Thanks for using Shane’s!</h1>
            <p className="mt-3 leading-relaxed">
              If the app made running your pool easier, you can leave an optional tip.
              It helps Sweetwater Technology cover hosting and keep improving the app.
            </p>
          </div>
        </div>

        <div className="px-6 py-7 sm:px-12 sm:py-9">
          <h2 className="shane-serif text-2xl font-black text-[#006D77]">How tips work</h2>
          <ul className="mt-4 list-disc space-y-3 pl-5 text-sm leading-relaxed marker:text-[#006D77] sm:text-base">
            <li>
              <strong>One payment.</strong> You choose the amount on our payment provider’s checkout page.
              Tips never renew and aren’t charitable donations.
            </li>
            <li>
              <strong>Use only your own money.</strong> Leave pool funds with your group.
              We never take a share of anyone’s winnings.
            </li>
            <li>
              <strong>Every feature stays free.</strong> A tip doesn’t buy tickets, pay pool dues,
              change your odds or affect your access to the app.
            </li>
          </ul>

          <div className="mt-6 border-t-2 border-dashed border-[#83C5BE] pt-6">
            {supportCheckoutUrl ? (
              <>
                <label className="flex cursor-pointer items-start gap-3 font-semibold">
                  <input
                    type="checkbox"
                    required
                    checked={agreed}
                    onChange={event => setAgreed(event.target.checked)}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-[#006D77]"
                  />
                  I agree to these terms and confirm I’m using my own money.
                </label>
                <a
                  role="link"
                  href={agreed ? supportCheckoutUrl : undefined}
                  aria-disabled={!agreed}
                  rel="noreferrer"
                  referrerPolicy="no-referrer"
                  className="mt-5 flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-[#006D77] px-5 py-3 font-black text-white hover:bg-[#004B53] aria-disabled:cursor-not-allowed aria-disabled:bg-[#EDF6F9] aria-disabled:text-[#456267]"
                >
                  Choose a tip amount <ArrowUpRight aria-hidden="true" size={18} />
                </a>
              </>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <p>Checkout isn’t open right now. Thanks for thinking of us!</p>
                <a href="/" className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-[#006D77] px-6 py-3 font-black text-white hover:bg-[#004B53]">
                  <ArrowLeft aria-hidden="true" size={18} /> Back home
                </a>
              </div>
            )}
          </div>

          <p className="mt-5 text-sm leading-relaxed">
            For help with a receipt or a refund request,{' '}
            <a href="/contact" className="font-bold text-[#006D77] underline underline-offset-2">contact support</a>.
          </p>
        </div>
      </main>

      <footer className="mx-auto max-w-3xl py-5">
        <nav aria-label="Site information" className="flex flex-wrap justify-center gap-x-6 text-sm font-semibold text-[#006D77]">
          <a href="/terms" className="py-3 hover:underline">Terms</a>
          <a href="/privacy" className="py-3 hover:underline">Privacy</a>
          <a href="/contact" className="py-3 hover:underline">Contact</a>
        </nav>
      </footer>
    </div>
  );
};

export default SupportPage;
