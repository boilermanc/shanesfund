import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Copy, Share2 } from 'lucide-react';
import { joinInviteUrl, sharePoolInvite } from '../utils/joinInvite';
import FocusTrap from './FocusTrap';

interface InviteShareScreenProps {
  poolName: string;
  inviteCode: string;
  onClose: () => void;
}

const InviteShareScreen: React.FC<InviteShareScreenProps> = ({ poolName, inviteCode, onClose }) => {
  const qr = useRef<HTMLCanvasElement>(null);
  const [qrError, setQrError] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    setQrError(false);
    import('../utils/inviteQr').then(({ drawInviteQr }) => {
      if (!cancelled && qr.current) drawInviteQr(qr.current, joinInviteUrl(inviteCode));
    }).catch(() => { if (!cancelled) setQrError(true); });
    return () => { cancelled = true; };
  }, [inviteCode]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(inviteCode);
      setMessage('Invite code copied.');
    } catch {
      setMessage('Select the invite code above and copy it manually.');
    }
  };

  const handleShare = async () => {
    setMessage('');
    try {
      if (await sharePoolInvite(poolName, inviteCode) === 'copied') setMessage('Invite link copied.');
    } catch {
      setMessage('Could not share the link. Use the invite code above.');
    }
  };

  return (
    <FocusTrap onClose={onClose}>
      <motion.div
        initial={{ opacity: 0, y: 100 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 100 }}
        className="fixed inset-0 z-[700] bg-[#EDF6F9] flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-label="Invite to pool"
      >
      <header className="px-4 sm:px-6 pt-10 sm:pt-14 pb-4 sm:pb-6 flex items-center justify-between bg-white border-b border-[#FFDDD2]">
        <h2 className="text-lg sm:text-xl font-black text-[#006D77] tracking-tight">Invite to Pool</h2>
        <button 
          onClick={onClose}
          aria-label="Close invitation"
          className="p-2 sm:p-2.5 rounded-xl sm:rounded-2xl bg-[#EDF6F9] text-[#006D77]"
        >
          <X size={20} />
        </button>
      </header>

      <main className="flex-1 px-6 sm:px-8 pt-6 sm:pt-10 pb-20 overflow-y-auto flex flex-col items-center">
        <div className="text-center mb-6 sm:mb-10">
          <p className="text-[9px] sm:text-[10px] font-black text-[#83C5BE] uppercase tracking-[0.3em] mb-2">Invite friends to</p>
          <h3 className="text-2xl sm:text-3xl font-black text-[#006D77] tracking-tighter leading-tight px-4">
            {poolName}
          </h3>
        </div>

        {qrError ? (
          <p role="status" className="mb-6 text-[#006D77]">QR code unavailable. Share the link or code below.</p>
        ) : (
          <canvas
            ref={qr}
            role="img"
            aria-label="Scan this QR code to preview the pool invitation"
            className="mb-6 w-56 max-w-full shrink-0 rounded-2xl bg-white shadow-sm sm:w-64"
          />
        )}

        {/* Code Display */}
        <div className="text-center space-y-2 sm:space-y-3 mb-8 sm:mb-12">
          <p className="text-[9px] sm:text-[10px] font-black text-[#83C5BE] uppercase tracking-[0.3em] sm:tracking-[0.4em]">Pool Access Code</p>
          <div className="bg-white border-2 border-dashed border-[#83C5BE] px-5 sm:px-8 py-3 sm:py-4 rounded-xl sm:rounded-2xl inline-flex items-center gap-3 sm:gap-4">
            <span className="text-xl sm:text-2xl font-black text-[#006D77] tracking-[0.15em] sm:tracking-[0.2em] font-mono">{inviteCode}</span>
            <button onClick={handleCopyCode} aria-label="Copy invite code" className="text-[#83C5BE] hover:text-[#006D77] transition-colors">
              <Copy size={18} />
            </button>
          </div>
        </div>

        {/* Actions */}
        <div className="w-full space-y-3 sm:space-y-4">
          <button 
            onClick={handleShare}
            className="w-full py-4 sm:py-6 rounded-[2rem] sm:rounded-[2.5rem] bg-[#E29578] text-white font-black text-base sm:text-lg shadow-xl shadow-[#FFDDD2] btn-shimmer flex items-center justify-center gap-2 sm:gap-3 active:scale-95 transition-all"
          >
            <Share2 size={20} />
            Share invite link
          </button>
          
          <p role="status" className="text-center text-sm font-bold text-[#006D77]">{message}</p>
          <p className="text-center text-sm text-[#004B53]">
            Open the link or scan the QR code to preview this pool. You can also enter the code in Join Pool.
          </p>
        </div>
      </main>
      </motion.div>
    </FocusTrap>
  );
};

export default InviteShareScreen;
