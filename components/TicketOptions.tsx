import React from 'react';
import { MULTIPLIERS, type Game, type Jurisdiction } from '../supabase/functions/_shared/gameRules.ts';

interface Props {
  game: Game;
  jurisdiction: Jurisdiction;
  onLocation: (location: Jurisdiction) => void;
  multiplier: number;
  onMultiplier: (value: number) => void;
}

export default function TicketOptions({ game, jurisdiction, onLocation, multiplier, onMultiplier }: Props) {
  const powerball = game === 'powerball';
  return (
    <div className="space-y-3 text-[#006D77] mb-4">
      <fieldset>
        <legend className="text-xs font-bold mb-2">{powerball ? 'Power Play purchased?' : 'Multiplier printed on this play'}</legend>
        <div className="flex flex-wrap gap-1.5">
          {(powerball ? [0, 1] : [0, ...MULTIPLIERS]).map(value => (
            <button type="button" key={value} aria-pressed={value === multiplier}
              onClick={() => onMultiplier(value)}
              className={`px-3 py-2 rounded-full text-xs font-bold ${value === multiplier ? 'bg-[#006D77] text-white' : 'bg-[#EDF6F9] border border-[#83C5BE]'}`}>
              {powerball ? (value ? 'Yes' : 'No') : (value ? `x${value}` : 'Unsure')}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block text-xs font-bold">
        Where was this ticket purchased?
        <select value={jurisdiction ?? ''} onChange={e => onLocation(e.target.value === 'CA' ? 'CA' : e.target.value === 'fixed' ? 'fixed' : null)}
          className="block w-full mt-1 p-2 rounded-xl bg-[#EDF6F9] border border-[#83C5BE]">
          <option value="">Unsure</option>
          <option value="fixed">Outside California</option>
          <option value="CA">California</option>
        </select>
      </label>
      {(jurisdiction !== 'fixed' || (!powerball && !multiplier)) && (
        <p className="text-xs">We’ll check your numbers and leave the prize amount pending until verified.</p>
      )}
    </div>
  );
}
