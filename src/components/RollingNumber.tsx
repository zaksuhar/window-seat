import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

interface RollingNumberProps {
  value: string;
  className?: string;
}

/**
 * Benji Taylor / Family-style rolling tabular telemetry value:
 * smoothly slides vertical digit transitions without layout shift,
 * and disables rolling motion automatically when Reduce Motion is enabled.
 */
export const RollingNumber: React.FC<RollingNumberProps> = ({ value, className = '' }) => {
  const prefersReduced = useReducedMotion();
  if (prefersReduced) {
    return <span className={`inline-flex tabular-nums ${className}`}>{value}</span>;
  }
  return (
    <span className={`inline-flex overflow-hidden align-baseline tabular-nums ${className}`}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -8, opacity: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="inline-block"
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
};
