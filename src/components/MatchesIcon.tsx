import React from 'react';
import { ZenMatchesIcon } from './ZenIcons';

interface MatchesIconProps {
  className?: string;
}

export const MatchesIcon: React.FC<MatchesIconProps> = ({ className = 'h-[1.5625rem] w-[1.5625rem]' }) => (
  <ZenMatchesIcon className={className} />
);
