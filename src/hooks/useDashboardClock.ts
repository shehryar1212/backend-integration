import { useEffect, useState } from 'react';
import { getUTCISODate } from '../utils/rightsEngine';

/**
 * Keeps date-driven dashboard views current while they remain open.
 * The timestamp supports exact-time expirations; the date supports UTC
 * license and campaign boundaries.
 */
export function useDashboardClock() {
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const currentDate = getUTCISODate(new Date(currentTime));

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now());
    }, 60_000);

    return () => window.clearInterval(intervalId);
  }, []);

  return { currentDate, currentTime };
}
