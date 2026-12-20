import React from 'react';
import { AnimatePresence, motion } from 'motion/react';

interface MorphIconProps {
  /** Unique state key that triggers the crisp spring-morph crossfade when toggled. */
  stateKey: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Benji Taylor-inspired spring icon morph transition:
 * Crisp 170ms spring scale + opacity + subtle optical blur crossfade on state flips
 * (Play/Pause, 3D/2D, Satellite/Dark, Track/Fit, Rail Collapse/Expand).
 */
export const MorphIcon: React.FC<MorphIconProps> = ({
  stateKey,
  children,
  className = 'inline-flex items-center justify-center',
}) => (
  <AnimatePresence mode="popLayout" initial={false}>
    <motion.span
      key={stateKey}
      initial={{ opacity: 0, scale: 0.72, filter: 'blur(2px)' }}
      animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
      exit={{ opacity: 0, scale: 0.72, filter: 'blur(2px)' }}
      transition={{ duration: 0.17, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.span>
  </AnimatePresence>
);

export default MorphIcon;
