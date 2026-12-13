import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, HelpCircle } from 'lucide-react';

export const poolFAQs = [
  {
    category: 'Getting Started',
    question: 'Is the whole app free?',
    answer: 'Yes. Every feature is free for every member. You can create as many pools, invite as many people and track as many tickets as you like. Your group still buys its own tickets outside the app.'
  },
  {
    category: 'Winnings & Money',
    question: 'Who gets a share when a pool wins?',
    answer: 'Pay in full and log your payment before that draw’s cutoff. Each confirmed payer gets one equal share, including the captain. Your group handles payouts outside the app.'
  },
  {
    category: 'Winnings & Money',
    question: 'What if I paid on time but forgot to log it?',
    answer: 'Ask your captain to verify that the pool received your full payment for that draw before the cutoff. If they add the missed entry, everyone in the pool gets an in-app notice. A finalized split stays unchanged during review.'
  },
  {
    category: 'Winnings & Money',
    question: 'Who can approve a change to a finalized split?',
    answer: 'Two members who paid and have shares in that draw must approve in the draw’s ledger. The captain and the member being added cannot vote. If only one reviewer qualifies, their approval is enough. If no one qualifies or any reviewer flags a dispute, the original shares stay frozen for manual review.'
  },
  {
    category: 'Winnings & Money',
    question: 'What if we already paid out the prize?',
    answer: 'Everyone in the pool gets an in-app notice when the split changes. The ledger tracks revised shares and the difference from the previous split. Check what your group already paid and settle any difference outside the app. The app never moves money.'
  },
  {
    category: 'Winnings & Money',
    question: 'Why is a split on hold?',
    answer: 'The captain needs to review all payments recorded for that draw. They can confirm or reject them after the cutoff. The app leaves the prize unsplit if no payment qualifies.'
  },
  {
    category: 'Winnings & Money',
    question: 'Do you take a cut of winnings?',
    answer: 'No. Your pool keeps its winnings. After a win, we may email the captain to say congratulations and thank you. We include a link to our support page only if the captain has opted in.'
  },
  {
    category: 'Winnings & Money',
    question: 'How can I support the app?',
    answer: 'Captains can opt in to a support link under Profile → Notification Settings. When available, it lets you leave a one-time tip using your own money. Tipping has no effect on access to the app.'
  },
  {
    category: 'Getting Started',
    question: 'How do I invite people to my pool?',
    answer: 'Create a pool and share its invite link with your group by text, email or your favorite messaging app.'
  },
  {
    category: 'Tickets & Scanning',
    question: 'Can I buy lottery tickets here?',
    answer: 'No. Your group buys tickets separately and uses the app to keep track of them. Check the lottery rules where you play before starting a pool.'
  },
  {
    category: 'Tickets & Scanning',
    question: 'Which lotteries can I track?',
    answer: 'You can track Powerball and Mega Millions tickets.'
  },
  {
    category: 'Tickets & Scanning',
    question: 'How does ticket scanning work?',
    answer: 'Take a photo of your ticket. Check the numbers and draw date against the printed ticket, correct any mistakes and save the plays to your pool.'
  },
  {
    category: 'Privacy',
    question: 'What can other pool members see?',
    answer: 'Members can see your pool’s tickets and numbers, who’s in the pool and which contributions the captain has confirmed. See our Privacy Policy for details.'
  }
];

interface FAQItemProps {
  question: string;
  answer: string;
  isOpen: boolean;
  onToggle: () => void;
  index: number;
}

const FAQItem: React.FC<FAQItemProps> = ({ question, answer, isOpen, onToggle, index }) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.4, delay: index * 0.05 }}
      className="border-b border-[#006D77]/10 last:border-b-0"
    >
      <button
        aria-expanded={isOpen}
        onClick={onToggle}
        className="w-full py-5 sm:py-6 flex items-center justify-between text-left group"
      >
        <span className="text-base sm:text-lg font-bold text-[#006D77] pr-4 group-hover:text-[#006D77]/80 transition-colors">
          {question}
        </span>
        <motion.div
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.2 }}
          className="flex-shrink-0"
        >
          <ChevronDown
            size={20}
            className={`transition-colors ${isOpen ? 'text-[#E29578]' : 'text-[#83C5BE]'}`}
          />
        </motion.div>
      </button>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <p className="pb-5 sm:pb-6 text-sm sm:text-base text-[#006D77]/70 font-medium leading-relaxed pr-8">
              {answer}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

const FAQ: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" className="py-16 sm:py-20 md:py-28 bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="text-center mb-10 sm:mb-14"
        >
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#006D77]/10 text-[#006D77] mb-4">
            <HelpCircle size={28} />
          </div>
          <h2 className="shane-serif text-3xl sm:text-4xl md:text-5xl font-black text-[#006D77] mb-3 sm:mb-4">
            Frequently Asked Questions
          </h2>
          <p className="text-base sm:text-lg text-[#006D77]/70 font-medium">
            Got questions? We've got answers.
          </p>
        </motion.div>

        {/* FAQ List */}
        <div className="bg-[#EDF6F9] rounded-[1.5rem] sm:rounded-[2rem] p-4 sm:p-6 md:p-8">
          {poolFAQs.map((faq, index) => (
            <FAQItem
              key={index}
              question={faq.question}
              answer={faq.answer}
              isOpen={openIndex === index}
              onToggle={() => setOpenIndex(openIndex === index ? null : index)}
              index={index}
            />
          ))}
        </div>
      </div>
    </section>
  );
};

export default FAQ;
