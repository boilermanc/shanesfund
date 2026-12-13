import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface ShaneMascotProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  animate?: boolean;
  expression?: 'normal' | 'confident' | 'excited' | 'thoughtful' | 'sad' | 'happy';
  className?: string;
  decorative?: boolean;
}

const dimensions = {
  xs: 'w-8 h-8',
  sm: 'w-12 h-12',
  md: 'w-24 h-24',
  lg: 'w-32 h-32',
  xl: 'w-48 h-48',
};

// Each portrait fills a square in the same 3 × 2 sheet.
const positions = {
  normal: '0% 0%',
  confident: '50% 0%',
  excited: '100% 0%',
  thoughtful: '0% 100%',
  sad: '50% 100%',
  happy: '100% 100%',
};

const ShaneMascot: React.FC<ShaneMascotProps> = ({
  size = 'md', animate = false, expression = 'normal', className = '', decorative = false,
}) => {
  const reducedMotion = useReducedMotion();
  const animated = animate && !reducedMotion;

  return (
    <motion.div
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : 'Shane'}
      aria-hidden={decorative || undefined}
      animate={animated ? {
        rotate: [0, -3, 3, 0],
        y: [0, -2, 0]
      } : {}}
      transition={animated ? {
        duration: 5,
        repeat: Infinity,
        ease: "easeInOut"
      } : {}}
      className={`shrink-0 rounded-full bg-[#B4E9D9] ring-2 ring-white shadow-sm ${dimensions[size]} ${className}`}
      style={{
        backgroundImage: 'url(/shane-expressions.webp)',
        backgroundSize: '300% 200%',
        backgroundPosition: positions[expression],
      }}
    />
  );
};

export default ShaneMascot;
